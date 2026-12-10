/**
 * Draws a flowchart as cards of Markdown, rendered by Obsidian, laid out by
 * ELK and joined by right-angled lines.
 *
 * Each card is rendered first and measured, so the layout leaves exactly the
 * room its content takes, headings and code blocks included.
 */

import { type App, Component, Keymap, MarkdownRenderer } from "obsidian";
import { type Flowchart, appearance, cardText } from "./mermaid-flowchart.ts";
import { type Crossing, type Point, type RoutedEdge, type Size, crossings, layoutChart, roundedPath } from "./mermaid-layout.ts";

export interface CardScene {
	el: HTMLElement;
	size: Size;
	component: Component;
}

const SVG = "http://www.w3.org/2000/svg";
// Content pixels.
const GROUP_PADDING = 20;
const CORNER_RADIUS = 10;
const HOP_RADIUS = 5;
// The arrowhead's length along its line and half its width across it.
const ARROW_LENGTH = 10;
const ARROW_HALF_WIDTH = 4;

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
		const drawn = layout.edges.filter((routed) => routed.edge.line !== "invisible");
		const hops = crossings(drawn.map((routed) => routed.points));
		const lines = drawn.map((routed, i) => drawLine(svg, routed, hops[i]));
		el.insertBefore(svg, cards.values().next().value ?? null);

		for (const [id, box] of layout.nodes) place(cards.get(id)!, box);
		const labels = new Map<RoutedEdge, HTMLElement>();
		for (const routed of layout.edges) {
			if (!routed.label || !routed.edge.label) continue;
			const label = el.createDiv({ cls: "slate-mermaid-edge-label", text: routed.edge.label });
			place(label, routed.label);
			labels.set(routed, label);
		}
		highlightOnHover(svg, lines, drawn.map((routed) => labels.get(routed) ?? null));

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
	return svgElement("svg", "slate-mermaid-edges", { width: String(size.width), height: String(size.height) });
}

/** A line with its arrowheads, and a wider stroke along it that catches the pointer. */
function drawLine(svg: SVGSVGElement, routed: RoutedEdge, hops: Crossing[]): SVGGElement {
	const { edge, points } = routed;
	const line = svgElement("g", `slate-mermaid-edge is-${edge.line}`);
	const d = roundedPath(points, CORNER_RADIUS, { at: hops, radius: HOP_RADIUS });
	line.appendChild(svgElement("path", "slate-mermaid-edge-line", { d }));
	if (edge.arrowEnd) line.appendChild(arrowHead(points[points.length - 1], points[points.length - 2]));
	if (edge.arrowStart) line.appendChild(arrowHead(points[0], points[1]));
	line.appendChild(svgElement("path", "slate-mermaid-edge-hit", { d }));
	svg.appendChild(line);
	return line;
}

/** An arrowhead whose tip sits on `tip`, pointing away from `from`. */
function arrowHead(tip: Point, from: Point): SVGPathElement {
	const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
	const [ux, uy] = [(tip.x - from.x) / length, (tip.y - from.y) / length];
	const [bx, by] = [tip.x - ux * ARROW_LENGTH, tip.y - uy * ARROW_LENGTH];
	const [nx, ny] = [-uy * ARROW_HALF_WIDTH, ux * ARROW_HALF_WIDTH];
	const d = `M${bx + nx},${by + ny} L${tip.x},${tip.y} L${bx - nx},${by - ny} z`;
	return svgElement("path", "slate-mermaid-arrow", { d });
}

/** Lights up the line or label under the pointer, drawn again above the other lines to follow it through them. */
function highlightOnHover(svg: SVGSVGElement, lines: SVGGElement[], labels: (HTMLElement | null)[]): void {
	const top = svgElement("g", "slate-mermaid-edge-top");
	svg.appendChild(top);
	const light = (i: number, on: boolean) => {
		lines[i].classList.toggle("is-highlighted", on);
		labels[i]?.toggleClass("is-highlighted", on);
		top.replaceChildren();
		if (!on) return;
		const copy = lines[i].cloneNode(true) as SVGGElement;
		copy.querySelector(".slate-mermaid-edge-hit")?.remove();
		const halo = copy.querySelector(".slate-mermaid-edge-line")!.cloneNode() as SVGPathElement;
		halo.setAttribute("class", "slate-mermaid-edge-halo");
		copy.prepend(halo);
		top.appendChild(copy);
	};
	lines.forEach((line, i) => {
		for (const target of [line.querySelector(".slate-mermaid-edge-hit"), labels[i]]) {
			target?.addEventListener("pointerenter", () => light(i, true));
			target?.addEventListener("pointerleave", () => light(i, false));
		}
	});
}

function svgElement<K extends keyof SVGElementTagNameMap>(tag: K, cls: string, attributes: Record<string, string> = {}): SVGElementTagNameMap[K] {
	const element = document.createElementNS(SVG, tag);
	element.setAttribute("class", cls);
	for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
	return element;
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
