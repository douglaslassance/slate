/** Opens Mermaid and DOT files on an infinite canvas: flowcharts and DOT graphs as Markdown cards, other diagrams through Obsidian's Mermaid. */

import { Component, FileView, type Menu, type TFile, type WorkspaceLeaf, loadMermaid, setIcon, setTooltip } from "obsidian";
import { type Size, type View, centered, fitted, stepScale, zoomAt, zoomTo } from "./viewport.ts";
import { type DiagramDirection, type Flowchart, mermaidSafe, orient, parseFlowchart } from "./mermaid-flowchart.ts";
import { renderCards } from "./mermaid-cards.ts";
import { type Token, highlight } from "./mermaid-highlight.ts";
import { DOT_EXTENSIONS, isDotFile, parseDot } from "./dot-graph.ts";
import { type ExportFormat, exportWithNotice } from "./mermaid-export.ts";

export const MERMAID_VIEW_TYPE = "slate-mermaid";
export const MERMAID_EXTENSIONS = ["mmd", "mermaid"];
export const DIAGRAM_EXTENSIONS = [...MERMAID_EXTENSIONS, ...DOT_EXTENSIONS];

// A menu section of Slate's own, so the exports sit apart from the rest.
const EXPORT_SECTION = "slate-export";

// Screen pixels of margin around a fitted diagram.
const PADDING = 48;
// Content pixels between grid dots at 100%.
const GRID = 24;

let renderCount = 0;

// A FileView, since a TextFileView writes its copy back on close, over edits made in another editor.
export class MermaidView extends FileView {
	private canvas!: DiagramCanvas;
	private toolbar!: Toolbar;
	private errorEl!: HTMLElement;
	private sourceEl!: HTMLElement;
	private sourceAction!: HTMLElement;
	private showingSource = false;
	private source: string | null = null;
	private latestRender = 0;
	private sceneComponent: Component | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private convertToCanvas: (file: TFile) => void,
		private exportScale: () => number,
		private direction: () => DiagramDirection
	) {
		super(leaf);
	}

	getViewType(): string {
		return MERMAID_VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "Diagram";
	}

	getIcon(): string {
		return "workflow";
	}

	canAcceptExtension(extension: string): boolean {
		return DIAGRAM_EXTENSIONS.includes(extension);
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("slate-mermaid-view");
		this.canvas = this.addChild(new DiagramCanvas(this.contentEl));
		this.toolbar = new Toolbar(this.contentEl, this.canvas);
		this.canvas.onScale = (scale) => this.toolbar.setScale(scale);
		this.canvas.onShown = () => this.redraw();
		this.errorEl = this.contentEl.createDiv({ cls: "slate-mermaid-error" });
		this.errorEl.hide();
		this.sourceEl = this.contentEl.createEl("pre", { cls: "slate-mermaid-source" });
		this.sourceEl.hide();
		this.sourceAction = this.addAction("code", "Show source", () => this.toggleSource());

		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (file === this.file) void this.reload(file as TFile);
			})
		);
	}

	async onLoadFile(file: TFile): Promise<void> {
		this.source = null;
		this.sourceEl.empty();
		this.canvas.clear();
		await this.reload(file);
	}

	async onUnloadFile(): Promise<void> {
		this.source = null;
		this.canvas.clear();
		this.setSceneComponent(null);
		this.hideError();
	}

	async onClose(): Promise<void> {
		this.setSceneComponent(null);
	}

	zoomIn(): void {
		this.canvas.zoomIn();
	}

	zoomOut(): void {
		this.canvas.zoomOut();
	}

	actualSize(): void {
		this.canvas.actualSize();
	}

	fit(): void {
		this.canvas.fit();
	}

	/** Draws the diagram again, as after a change to a setting it is drawn by. */
	redraw(): void {
		if (this.file && this.source !== null) void this.show(this.source, this.file.path);
	}

	/** Swaps the drawn diagram for the Mermaid it is drawn from. */
	toggleSource(): void {
		this.showingSource = !this.showingSource;
		setIcon(this.sourceAction, this.showingSource ? "workflow" : "code");
		setTooltip(this.sourceAction, this.showingSource ? "Show diagram" : "Show source");
		this.sourceEl.toggle(this.showingSource);
		this.errorEl.toggle(!this.showingSource && this.errorEl.hasChildNodes());
		this.toolbar.setVisible(!this.showingSource && this.canvas.hasDiagram);
	}

	onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		// A separator only falls between sections, so the exports take the slot Obsidian keeps for plugins.
		(menu as Menu & { addSections?: (sections: string[]) => void }).addSections?.([EXPORT_SECTION]);
		menu.addItem((item) =>
			item
				.setSection("action")
				.setIcon("layout-dashboard")
				.setTitle("Convert to canvas")
				.onClick(() => {
					if (this.file) this.convertToCanvas(this.file);
				})
		);
		for (const format of ["png", "svg", "pdf"] as const) {
			menu.addItem((item) =>
				item
					.setSection(EXPORT_SECTION)
					.setIcon("image-down")
					.setTitle(`Export as ${format.toUpperCase()}`)
					.onClick(() => void this.export(format))
			);
		}
	}

	async export(format: ExportFormat): Promise<void> {
		if (this.file) await exportWithNotice(this.app, this.file, format, this.exportScale(), this.direction());
	}

	private async reload(file: TFile): Promise<void> {
		const source = await this.app.vault.read(file);
		if (file !== this.file || source === this.source) return;
		this.source = source;
		this.renderSource(source);
		await this.show(source, file.path);
	}

	private async show(source: string, key: string): Promise<void> {
		const render = ++this.latestRender;
		try {
			const dot = isDotFile(this.file?.extension ?? "");
			const mermaid = dot ? null : await loadMermaid();
			const drawable = mermaidSafe(source);
			await mermaid?.parse(drawable);
			const chart = orient(dot ? parseDot(source) : flowchartOf(source), this.direction());
			// A hidden pane measures every card as empty, so the cards wait until it shows.
			if (chart && !this.canvas.isShown) return;
			if (chart) {
				const scene = await renderCards(this.app, chart, key, this.canvas.measuringRoot);
				if (render !== this.latestRender) {
					scene.el.remove();
					scene.component.unload();
					return;
				}
				this.canvas.showScene(scene.el, scene.size, key);
				this.setSceneComponent(scene.component);
			} else {
				const { svg } = await mermaid!.render(`slate-mermaid-${++renderCount}`, drawable);
				if (render !== this.latestRender) return;
				this.canvas.show(svg, key);
				this.setSceneComponent(null);
			}
			this.canvas.setDimmed(false);
			this.toolbar.setVisible(!this.showingSource && this.canvas.hasDiagram);
			this.hideError();
		} catch (err) {
			if (render !== this.latestRender) return;
			if (this.canvas.key !== key) this.canvas.clear();
			this.canvas.setDimmed(this.canvas.hasDiagram);
			this.toolbar.setVisible(!this.showingSource && this.canvas.hasDiagram);
			this.showError("Syntax error", errorMessage(err), !this.canvas.hasDiagram);
		}
	}

	/** Draws the source a line at a time, so CSS can number the lines without the numbers being copied. */
	private renderSource(source: string): void {
		this.sourceEl.empty();
		const lines: Token[][] = isDotFile(this.file?.extension ?? "")
			? source.split("\n").map((text) => [{ kind: "text", text }])
			: highlight(source);
		for (const tokens of lines) {
			const line = this.sourceEl.createDiv({ cls: "slate-mermaid-source-line" });
			for (const token of tokens) line.createSpan({ cls: `slate-mermaid-token is-${token.kind}`, text: token.text });
		}
	}

	/** Keeps the Markdown of the cards on screen alive, and only those. */
	private setSceneComponent(component: Component | null): void {
		this.sceneComponent?.unload();
		this.sceneComponent = component;
	}

	private showError(title: string, message: string, centeredOnCanvas: boolean): void {
		this.errorEl.empty();
		this.errorEl.toggleClass("is-centered", centeredOnCanvas);
		const card = this.errorEl.createDiv({ cls: "slate-mermaid-error-card" });
		card.setAttr("role", "alert");
		setIcon(card.createDiv({ cls: "slate-mermaid-error-icon" }), "alert-triangle");
		const body = card.createDiv({ cls: "slate-mermaid-error-body" });
		body.createDiv({ cls: "slate-mermaid-error-title", text: title });
		if (message) body.createEl("pre", { cls: "slate-mermaid-error-message", text: message });
		this.errorEl.toggle(!this.showingSource);
	}

	private hideError(): void {
		this.errorEl.empty();
		this.errorEl.hide();
	}
}

/** The flowchart to draw as cards, or null to leave the diagram to Mermaid. */
export function flowchartOf(source: string): Flowchart | null {
	try {
		return parseFlowchart(source);
	} catch {
		return null;
	}
}

export function errorMessage(err: unknown): string {
	const message = err instanceof Error ? err.message : String((err as { message?: unknown })?.message ?? err);
	return message.trim();
}

class Toolbar {
	private el: HTMLElement;
	private scaleEl: HTMLElement;

	constructor(parent: HTMLElement, canvas: DiagramCanvas) {
		this.el = parent.createDiv({ cls: "slate-mermaid-toolbar" });
		this.button("minus", "Zoom out", () => canvas.zoomOut());
		this.scaleEl = this.el.createEl("button", { cls: "slate-mermaid-scale", text: "100%" });
		setTooltip(this.scaleEl, "Actual size");
		this.scaleEl.addEventListener("click", () => canvas.actualSize());
		this.button("plus", "Zoom in", () => canvas.zoomIn());
		this.el.createDiv({ cls: "slate-mermaid-toolbar-separator" });
		this.button("scan", "Zoom to fit", () => canvas.fit());
		this.setVisible(false);
	}

	setScale(scale: number): void {
		this.scaleEl.setText(`${Math.round(scale * 100)}%`);
	}

	setVisible(visible: boolean): void {
		this.el.toggle(visible);
	}

	private button(icon: string, label: string, action: () => void): void {
		const button = this.el.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
		setIcon(button, icon);
		button.addEventListener("click", action);
	}
}

/** Pans with a drag or a scroll, zooms with a pinch or Cmd+scroll. */
class DiagramCanvas extends Component {
	key: string | null = null;
	onScale: ((scale: number) => void) | null = null;
	onShown: (() => void) | null = null;

	private viewport: HTMLElement;
	private host: HTMLElement;
	private svg: SVGSVGElement | null = null;
	private scene: HTMLElement | null = null;
	private size: Size | null = null;
	private view: View = { x: 0, y: 0, scale: 1 };
	private needsFit = false;
	private pointer: { id: number; x: number; y: number } | null = null;
	private box: Size = { width: 0, height: 0 };
	private observer: ResizeObserver;

	constructor(parent: HTMLElement) {
		super();
		this.viewport = parent.createDiv({ cls: "slate-mermaid-canvas" });
		this.host = this.viewport.createDiv({ cls: "slate-mermaid-diagram" });
		// Keeps the middle of the view where it was as the pane resizes.
		this.observer = new ResizeObserver(() => {
			const next = this.measure();
			if (this.box.width && this.box.height) {
				this.view = {
					...this.view,
					x: this.view.x + (next.width - this.box.width) / 2,
					y: this.view.y + (next.height - this.box.height) / 2,
				};
				this.apply();
			}
			const shown = !this.box.width && next.width > 0;
			this.box = next;
			if (!shown) return;
			if (this.needsFit) this.frameFresh();
			this.onShown?.();
		});
	}

	get hasDiagram(): boolean {
		return this.svg !== null || this.scene !== null;
	}

	get isShown(): boolean {
		return this.viewport.clientWidth > 0;
	}

	/** Where a scene can be laid out to be measured before it is shown. */
	get measuringRoot(): HTMLElement {
		return this.viewport;
	}

	onload(): void {
		this.observer.observe(this.viewport);
		this.registerDomEvent(this.viewport, "wheel", (e) => this.onWheel(e), { passive: false });
		this.registerDomEvent(this.viewport, "pointerdown", (e) => this.onPointerDown(e));
		this.registerDomEvent(this.viewport, "pointermove", (e) => this.onPointerMove(e));
		this.registerDomEvent(this.viewport, "pointerup", (e) => this.onPointerUp(e));
		this.registerDomEvent(this.viewport, "pointercancel", (e) => this.onPointerUp(e));
		this.apply();
	}

	onunload(): void {
		this.observer.disconnect();
	}

	show(markup: string, key: string): void {
		const template = document.createElement("template");
		template.innerHTML = markup;
		const svg = template.content.querySelector("svg");
		if (!svg) return;
		let size = naturalSize(svg);

		svg.removeAttribute("width");
		svg.removeAttribute("height");
		svg.style.maxWidth = "none";
		svg.style.height = "";
		svg.style.display = "block";
		this.host.empty();
		this.host.appendChild(svg);
		if (!size) size = measuredSize(svg);
		this.svg = svg;
		this.scene = null;
		this.frame(size, key);
	}

	/** Shows HTML content of `size`, which a transform scales since it cannot be redrawn at a new size. */
	showScene(scene: HTMLElement, size: Size, key: string): void {
		this.host.empty();
		this.host.appendChild(scene);
		this.svg = null;
		this.scene = scene;
		this.frame(size, key);
	}

	/** A new `key` frames the diagram afresh; the same key keeps the view, as a reload should. */
	private frame(size: Size, key: string): void {
		this.size = size;
		if (key !== this.key) {
			this.key = key;
			this.frameFresh();
			return;
		}
		// A reload keeps the view, unless the pane was too small to frame it in the first place.
		this.needsFit = !this.isShown;
		this.apply();
	}

	/** Frames the diagram as a diagram is first shown, never larger than 100%. */
	private frameFresh(): void {
		if (!this.size) return;
		const box = this.measure();
		this.needsFit = !box.width || !box.height;
		this.view = fitted(this.size, box, PADDING, 1);
		this.apply();
	}

	clear(): void {
		this.needsFit = false;
		this.host.empty();
		this.svg = null;
		this.scene = null;
		this.size = null;
		this.key = null;
		this.setDimmed(false);
	}

	setDimmed(dimmed: boolean): void {
		this.host.toggleClass("is-stale", dimmed);
	}

	zoomIn(): void {
		const { width, height } = this.measure();
		this.view = zoomTo(this.view, stepScale(this.view.scale, 1), width / 2, height / 2);
		this.apply();
	}

	zoomOut(): void {
		const { width, height } = this.measure();
		this.view = zoomTo(this.view, stepScale(this.view.scale, -1), width / 2, height / 2);
		this.apply();
	}

	actualSize(): void {
		if (!this.size) return;
		this.view = centered(this.size, this.measure(), 1);
		this.apply();
	}

	fit(): void {
		if (!this.size) return;
		this.needsFit = false;
		this.view = fitted(this.size, this.measure(), PADDING);
		this.apply();
	}

	private measure(): Size {
		return { width: this.viewport.clientWidth, height: this.viewport.clientHeight };
	}

	/** An SVG is resized rather than scaled, which redraws it as vectors at every zoom. */
	private apply(): void {
		const { x, y, scale } = this.view;
		if (this.svg && this.size) {
			this.svg.setAttribute("width", String(this.size.width * scale));
			this.svg.setAttribute("height", String(this.size.height * scale));
		}
		const scaled = this.scene ? ` scale(${scale})` : "";
		this.host.style.transform = `translate(${snap(x)}px, ${snap(y)}px)${scaled}`;
		this.host.style.setProperty("--slate-mermaid-zoom", String(scale));
		let grid = GRID * scale;
		while (grid < 12) grid *= 2;
		while (grid > 48) grid /= 2;
		this.viewport.style.backgroundSize = `${grid}px ${grid}px`;
		this.viewport.style.backgroundPosition = `${x}px ${y}px`;
		this.onScale?.(scale);
	}

	private onWheel(event: WheelEvent): void {
		event.preventDefault();
		let { deltaX: dx, deltaY: dy } = event;
		if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
			dx *= 16;
			dy *= 16;
		} else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
			dx *= this.viewport.clientWidth;
			dy *= this.viewport.clientHeight;
		}
		// Chromium reports a trackpad pinch as a wheel with ctrlKey.
		if (event.ctrlKey || event.metaKey) {
			const rect = this.viewport.getBoundingClientRect();
			const speed = event.ctrlKey ? 0.01 : 0.002;
			this.view = zoomAt(this.view, Math.exp(-dy * speed), event.clientX - rect.left, event.clientY - rect.top);
		} else {
			this.view = { ...this.view, x: this.view.x - dx, y: this.view.y - dy };
		}
		this.apply();
	}

	private onPointerDown(event: PointerEvent): void {
		if (event.button !== 0 && event.button !== 1) return;
		// Links stay clickable and code stays selectable; everything else pans.
		if (event.button === 0 && (event.target as HTMLElement).closest("a, button, pre, code")) return;
		event.preventDefault();
		this.viewport.setPointerCapture(event.pointerId);
		this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
		this.viewport.addClass("is-dragging");
	}

	private onPointerMove(event: PointerEvent): void {
		if (!this.pointer || event.pointerId !== this.pointer.id) return;
		this.view = {
			...this.view,
			x: this.view.x + event.clientX - this.pointer.x,
			y: this.view.y + event.clientY - this.pointer.y,
		};
		this.pointer = { ...this.pointer, x: event.clientX, y: event.clientY };
		this.apply();
	}

	private onPointerUp(event: PointerEvent): void {
		if (!this.pointer || event.pointerId !== this.pointer.id) return;
		this.pointer = null;
		this.viewport.removeClass("is-dragging");
	}
}

/** Mermaid sizes its SVG to the page, so the natural size comes from the viewBox. */
export function naturalSize(svg: SVGSVGElement): Size | null {
	const [, , width, height] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
	if (width > 0 && height > 0) return { width, height };
	const w = parseFloat(svg.getAttribute("width") ?? "");
	const h = parseFloat(svg.getAttribute("height") ?? "");
	return w > 0 && h > 0 ? { width: w, height: h } : null;
}

/** For an SVG with neither a viewBox nor a size, the box its drawing takes once on the page. */
export function measuredSize(svg: SVGSVGElement): Size {
	const box = svg.getBBox();
	svg.setAttribute("viewBox", `${box.x} ${box.y} ${box.width} ${box.height}`);
	return { width: Math.max(box.width, 1), height: Math.max(box.height, 1) };
}

function snap(value: number): number {
	const ratio = window.devicePixelRatio || 1;
	return Math.round(value * ratio) / ratio;
}
