/**
 * Draws a flowchart as cards of Markdown, rendered by Obsidian, laid out by
 * ELK and joined by right-angled lines.
 *
 * Each card is rendered first and measured, so the layout leaves exactly the
 * room its content takes, headings and code blocks included.
 */

import { type App, Component, Keymap, MarkdownRenderer } from "obsidian";
import { type Flowchart, appearance, cardText } from "./mermaid-flowchart.ts";
import { type Size, layoutChart, roundedPath } from "./mermaid-layout.ts";

export interface CardScene {
	el: HTMLElement;
	size: Size;
	component: Component;
}

const SVG = "http://www.w3.org/2000/svg";
// Content pixels.
const GROUP_PADDING = 20;
const CORNER_RADIUS = 10;

let sceneCount = 0;

/** Builds the scene inside `parent`, hidden while it is measured. */
export async function renderCards(app: App, chart: Flowchart, sourcePath: string, parent: HTMLElement): Promise<CardScene> {
	const component = new Component();
	component.load();
	const el = parent.createDiv({ cls: "slate-mermaid-scene is-measuring" });
	try {
		const cards = new Map<string, HTMLElement>();
		for (const node of chart.nodes.values()) {
			const card = el.createDiv({ cls: "slate-mermaid-card markdown-rendered" });
			const { color, dashed } = appearance(chart, node);
			card.toggleClass("is-dashed", dashed);
			if (color) {
				card.addClass("has-color");
				card.style.setProperty("--slate-card-color", color);
			}
			await MarkdownRenderer.render(app, cardText(node), card, sourcePath, component);
			cards.set(node.id, card);
		}
		const titles = new Map<string, HTMLElement>();
		for (const subgraph of chart.subgraphs.values()) {
			const title = el.createDiv({ cls: "slate-mermaid-group-title markdown-rendered" });
			await MarkdownRenderer.render(app, subgraph.text, title, sourcePath, component);
			titles.set(subgraph.id, title);
		}

		await stylesApplied(el);

		// A card keeps the width it was measured at, so its text wraps the same once placed.
		const sizes = new Map<string, Size>();
		for (const card of cards.values()) {
			fitOneLiners(card);
			card.style.width = `${Math.ceil(card.getBoundingClientRect().width) + 1}px`;
		}
		for (const [id, card] of cards) {
			const rect = card.getBoundingClientRect();
			sizes.set(id, { width: Math.ceil(rect.width), height: Math.ceil(rect.height) });
		}
		const titleSizes = new Map<string, Size>();
		for (const [id, title] of titles) {
			title.style.width = `${Math.ceil(title.getBoundingClientRect().width) + 1}px`;
			titleSizes.set(id, measure(title));
		}

		const labelSizes = new Map<string, Size>();
		for (const edge of chart.edges) {
			if (!edge.label || labelSizes.has(edge.label)) continue;
			const probe = el.createDiv({ cls: "slate-mermaid-edge-label", text: edge.label });
			const rect = probe.getBoundingClientRect();
			labelSizes.set(edge.label, { width: Math.ceil(rect.width) + 1, height: Math.ceil(rect.height) });
			probe.remove();
		}

		const lay = () =>
			layoutChart(chart, (id) => sizes.get(id)!, {
				groupHeader: GROUP_PADDING,
				groupPadding: GROUP_PADDING,
				groupTitle: (id) => titleSizes.get(id)?.height,
				labelSize: (text) => labelSizes.get(text)!,
			});
		let layout = await lay();
		// A group narrower than its title wraps the title to its width, then makes room for the taller title.
		let wrapped = false;
		for (const [id, box] of layout.groups) {
			const title = titles.get(id)!;
			const room = box.width - 2 * GROUP_PADDING;
			if (titleSizes.get(id)!.width <= room) continue;
			title.style.width = `${room}px`;
			const size = measure(title);
			wrapped ||= size.height !== titleSizes.get(id)!.height;
			titleSizes.set(id, size);
		}
		if (wrapped) layout = await lay();

		for (const [id, box] of layout.groups) {
			const group = createDiv({ cls: "slate-mermaid-group" });
			group.style.setProperty("--slate-group-padding", `${GROUP_PADDING}px`);
			group.appendChild(titles.get(id)!);
			place(group, box);
			el.prepend(group);
		}

		const svg = edgeLayer(layout.size);
		const arrow = arrowMarker(svg);
		for (const routed of layout.edges) {
			if (routed.edge.line === "invisible") continue;
			const path = document.createElementNS(SVG, "path");
			path.setAttribute("d", roundedPath(routed.points, CORNER_RADIUS));
			path.setAttribute("class", `slate-mermaid-edge is-${routed.edge.line}`);
			if (routed.edge.arrowEnd) path.setAttribute("marker-end", `url(#${arrow})`);
			if (routed.edge.arrowStart) path.setAttribute("marker-start", `url(#${arrow})`);
			svg.appendChild(path);
		}
		el.insertBefore(svg, cards.values().next().value ?? null);

		for (const [id, box] of layout.nodes) place(cards.get(id)!, box);
		for (const routed of layout.edges) {
			if (!routed.label || !routed.edge.label) continue;
			place(el.createDiv({ cls: "slate-mermaid-edge-label", text: routed.edge.label }), routed.label);
		}

		el.style.width = `${layout.size.width}px`;
		el.style.height = `${layout.size.height}px`;
		el.addEventListener("click", (event) => openLink(app, event, sourcePath));
		el.removeClass("is-measuring");
		return { el, size: layout.size, component };
	} catch (err) {
		el.remove();
		component.unload();
		throw err;
	}
}

/** Widens a card past its reading width when a heading or inline code, which never wrap, needs the room. */
function fitOneLiners(card: HTMLElement): void {
	const lines = Array.from(card.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6, :not(pre) > code"));
	if (!lines.length) return;
	const style = getComputedStyle(card);
	const inset = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"].reduce(
		(sum, side) => sum + parseFloat(style[side as "paddingLeft"]),
		0,
	);
	// Inline code has no scroll width of its own, so its box is measured instead.
	const widest = Math.max(...lines.map((line) => Math.max(line.scrollWidth, line.getBoundingClientRect().width)));
	card.style.minWidth = `${Math.ceil(widest + inset)}px`;
}

/**
 * Waits for the fonts and for Slate's stylesheet, which a plugin reload can
 * attach a moment after the view renders, so the cards are measured as shown.
 */
async function stylesApplied(scene: HTMLElement): Promise<void> {
	await document.fonts.ready;
	for (let frame = 0; frame < 120 && getComputedStyle(scene).position !== "absolute"; frame++) {
		await new Promise((resolve) => requestAnimationFrame(resolve));
	}
}

function measure(el: HTMLElement): Size {
	const rect = el.getBoundingClientRect();
	return { width: Math.ceil(rect.width), height: Math.ceil(rect.height) };
}

function place(el: HTMLElement, box: { x: number; y: number; width: number; height: number }): void {
	el.style.left = `${box.x}px`;
	el.style.top = `${box.y}px`;
	el.style.width = `${box.width}px`;
	el.style.height = `${box.height}px`;
}

function edgeLayer(size: Size): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	svg.setAttribute("class", "slate-mermaid-edges");
	svg.setAttribute("width", String(size.width));
	svg.setAttribute("height", String(size.height));
	return svg;
}

/** One arrowhead for the scene, which turns to face either end of a line. */
function arrowMarker(svg: SVGSVGElement): string {
	const id = `slate-mermaid-arrow-${++sceneCount}`;
	const defs = document.createElementNS(SVG, "defs");
	const marker = document.createElementNS(SVG, "marker");
	marker.setAttribute("id", id);
	marker.setAttribute("viewBox", "0 0 10 10");
	marker.setAttribute("refX", "10");
	marker.setAttribute("refY", "5");
	marker.setAttribute("markerWidth", "10");
	marker.setAttribute("markerHeight", "10");
	marker.setAttribute("markerUnits", "userSpaceOnUse");
	marker.setAttribute("orient", "auto-start-reverse");
	const head = document.createElementNS(SVG, "path");
	head.setAttribute("d", "M0,1 L10,5 L0,9 z");
	head.setAttribute("class", "slate-mermaid-arrow");
	marker.appendChild(head);
	defs.appendChild(marker);
	svg.appendChild(defs);
	return id;
}

/** Rendered Markdown leaves links to the view that shows it. */
function openLink(app: App, event: MouseEvent, sourcePath: string): void {
	const link = (event.target as HTMLElement).closest("a");
	if (!link) return;
	event.preventDefault();
	if (link.hasClass("internal-link")) {
		const target = link.getAttr("data-href") ?? link.getAttr("href");
		if (target) void app.workspace.openLinkText(target, sourcePath, Keymap.isModEvent(event));
	} else {
		const href = link.getAttr("href");
		if (href) window.open(href);
	}
}
