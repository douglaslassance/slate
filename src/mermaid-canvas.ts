/**
 * Turns a Mermaid flowchart into an Obsidian canvas, and keeps that canvas in
 * step with the file.
 *
 * Every card, group and line Slate makes has an id starting with `mmd:`, which
 * is how a later sync tells them from what the user added by hand. A sync
 * keeps where the user moved and sized things and takes the text, colours and
 * line styles from the file.
 *
 * Line shapes and dashes go in `styleAttributes`, the Advanced Canvas plugin's
 * format, which plain Obsidian ignores.
 */

import { type FlowEdge, type FlowNode, type Flowchart, appearance, cardText } from "./mermaid-flowchart.ts";
import { type Box, layoutChart } from "./mermaid-layout.ts";

export type Side = "top" | "right" | "bottom" | "left";

export interface CanvasNode {
	id: string;
	type: string;
	x: number;
	y: number;
	width: number;
	height: number;
	text?: string;
	label?: string;
	color?: string;
	styleAttributes?: Record<string, string>;
	[key: string]: unknown;
}

export interface CanvasEdge {
	id: string;
	fromNode: string;
	fromSide: Side;
	toNode: string;
	toSide: Side;
	fromEnd?: "none" | "arrow";
	toEnd?: "none" | "arrow";
	label?: string;
	color?: string;
	styleAttributes?: Record<string, string>;
	[key: string]: unknown;
}

export interface CanvasData {
	nodes: CanvasNode[];
	edges: CanvasEdge[];
	[key: string]: unknown;
}

/** A freshly laid out canvas, with the group each card or group sits in. */
export interface Layout {
	canvas: CanvasData;
	parents: Map<string, string>;
}

const PREFIX = "mmd:";
// Canvas pixels.
const CARD_WIDTH = 280;
const GROUP_PADDING = 32;
// Roughly what a canvas card holds at the default font size.
const CHARS_PER_LINE = 32;
const LINE_HEIGHT = 26;
const CARD_PADDING = 36;

export function canvasId(mermaidId: string): string {
	return PREFIX + mermaidId;
}

export function isGenerated(canvas: CanvasData): boolean {
	return canvas.nodes.some((node) => node.id.startsWith(PREFIX));
}

export function estimateHeight(text: string): number {
	let lines = 0;
	let fenced = false;
	for (const line of text.split("\n")) {
		if (line.trim().startsWith("```")) {
			fenced = !fenced;
			lines += 0.5;
			continue;
		}
		// A heading's larger type fits fewer characters and takes more height per line.
		const scale = /^#{1,6}\s/.test(line) ? 1.4 : 1;
		lines += fenced ? 1 : scale * Math.max(1, Math.ceil((line.length * scale) / CHARS_PER_LINE));
	}
	return Math.round(CARD_PADDING + lines * LINE_HEIGHT);
}

export async function layoutFlowchart(chart: Flowchart): Promise<Layout> {
	const parents = new Map<string, string>();
	for (const [id, parent] of chart.parents) parents.set(canvasId(id), canvasId(parent));
	for (const subgraph of chart.subgraphs.values()) {
		if (subgraph.parent) parents.set(canvasId(subgraph.id), canvasId(subgraph.parent));
	}

	const texts = new Map<string, string>();
	for (const node of chart.nodes.values()) texts.set(node.id, cardText(node));
	const laid = await layoutChart(chart, (id) => ({ width: CARD_WIDTH, height: estimateHeight(texts.get(id)!) }), {
		groupHeader: GROUP_PADDING,
		groupPadding: GROUP_PADDING,
	});

	const round = (box: Box) => ({
		x: Math.round(box.x),
		y: Math.round(box.y),
		width: Math.round(box.width),
		height: Math.round(box.height),
	});
	const groups: CanvasNode[] = [...laid.groups].map(([id, box]) => ({
		id: canvasId(id),
		type: "group",
		...round(box),
		label: chart.subgraphs.get(id)!.title,
	}));
	const cards: CanvasNode[] = [...laid.nodes].map(([id, box]) => ({
		id: canvasId(id),
		type: "text",
		...round(box),
		text: texts.get(id)!,
		...nodeStyle(chart, chart.nodes.get(id)!),
	}));

	const nodes = [...groups, ...cards];
	const byId = new Map(nodes.map((n) => [n.id, n]));
	return { canvas: { nodes, edges: generatedEdges(chart, byId) }, parents };
}

/**
 * The fresh layout's cards and lines, placed where the user left the ones
 * already on `previous`, with what the user added by hand kept as it is.
 */
export function mergeCanvas(previous: CanvasData, fresh: Layout, chart: Flowchart): CanvasData {
	const old = new Map(previous.nodes.map((n) => [n.id, n]));
	const freshById = new Map(fresh.canvas.nodes.map((n) => [n.id, n]));
	const shift = layoutShift(fresh.canvas, old);

	const placed = new Map<string, CanvasNode>();
	for (const node of fresh.canvas.nodes) {
		const before = old.get(node.id);
		if (before) {
			const grew = before.text !== node.text && node.type === "text";
			placed.set(node.id, {
				...before,
				...content(node),
				height: grew ? Math.max(before.height, node.height) : before.height,
				styleAttributes: mergeStyle(before.styleAttributes, node.styleAttributes, ["border"]),
			});
		} else {
			const anchor = anchorShift(node.id, fresh, old, freshById) ?? shift;
			placed.set(node.id, { ...node, x: Math.round(node.x + anchor.x), y: Math.round(node.y + anchor.y) });
		}
	}

	// Inner groups first, so an outer group grows around an inner one that grew.
	const depth = (id: string): number => (fresh.parents.has(id) ? 1 + depth(fresh.parents.get(id)!) : 0);
	const groups = [...placed.values()].filter((n) => n.type === "group").sort((a, b) => depth(b.id) - depth(a.id));
	for (const group of groups) {
		const members = [...placed.values()].filter((n) => fresh.parents.get(n.id) === group.id);
		if (members.length) Object.assign(group, encompass(group, members));
	}

	const userNodes = previous.nodes.filter((n) => !n.id.startsWith(PREFIX));
	const nodes = [
		...userNodes.filter((n) => n.type === "group"),
		...[...placed.values()].sort((a, b) => Number(b.type === "group") - Number(a.type === "group")),
		...userNodes.filter((n) => n.type !== "group"),
	];

	const byId = new Map(nodes.map((n) => [n.id, n]));
	const oldEdges = new Map(previous.edges.map((e) => [e.id, e]));
	const edges = generatedEdges(chart, byId).map((edge) => {
		const before = oldEdges.get(edge.id);
		if (!before) return edge;
		return { ...edge, styleAttributes: mergeStyle(before.styleAttributes, edge.styleAttributes, ["path"]) };
	});
	const userEdges = previous.edges.filter(
		(e) => !e.id.startsWith(PREFIX) && byId.has(e.fromNode) && byId.has(e.toNode)
	);
	return { ...previous, nodes, edges: [...edges, ...userEdges] };
}

function generatedEdges(chart: Flowchart, nodes: Map<string, CanvasNode>): CanvasEdge[] {
	const seen = new Map<string, number>();
	const edges: CanvasEdge[] = [];
	for (const edge of chart.edges) {
		if (edge.line === "invisible") continue;
		const from = nodes.get(canvasId(edge.from));
		const to = nodes.get(canvasId(edge.to));
		if (!from || !to) continue;
		const base = canvasId(`${edge.from}->${edge.to}`);
		const count = seen.get(base) ?? 0;
		seen.set(base, count + 1);
		const [fromSide, toSide] = sides(from, to);
		// A canvas has no sockets, so a line names the port it plugs into instead.
		const label = edge.label || edge.toPort || edge.fromPort;
		edges.push({
			id: count ? `${base}#${count}` : base,
			fromNode: from.id,
			fromSide,
			toNode: to.id,
			toSide,
			...edgeEnds(edge),
			...(label ? { label } : {}),
			styleAttributes: {
				pathfindingMethod: "direct",
				...(edge.line === "dotted" ? { path: "short-dashed" } : {}),
			},
		});
	}
	return edges;
}

function edgeEnds(edge: FlowEdge): Pick<CanvasEdge, "fromEnd" | "toEnd"> {
	return {
		...(edge.arrowStart ? { fromEnd: "arrow" as const } : {}),
		...(edge.arrowEnd ? {} : { toEnd: "none" as const }),
	};
}

/** Which sides a line leaves and enters by, from where the two cards sit. */
export function sides(from: CanvasNode, to: CanvasNode): [Side, Side] {
	const dx = to.x + to.width / 2 - (from.x + from.width / 2);
	const dy = to.y + to.height / 2 - (from.y + from.height / 2);
	const apartVertically = to.y >= from.y + from.height || from.y >= to.y + to.height;
	const apartHorizontally = to.x >= from.x + from.width || from.x >= to.x + to.width;
	const vertical = apartVertically && (!apartHorizontally || Math.abs(dy) >= Math.abs(dx) * 0.6);
	if (vertical) return dy > 0 ? ["bottom", "top"] : ["top", "bottom"];
	return dx > 0 ? ["right", "left"] : ["left", "right"];
}

function nodeStyle(chart: Flowchart, node: FlowNode): Pick<CanvasNode, "color" | "styleAttributes"> {
	const { color, dashed } = appearance(chart, node);
	return {
		...(color ? { color } : {}),
		...(dashed ? { styleAttributes: { border: "dashed" } } : {}),
	};
}

/** What the file decides about a card, as opposed to where the user put it. */
function content(node: CanvasNode): Partial<CanvasNode> {
	const out: Partial<CanvasNode> = { type: node.type, color: node.color };
	if (node.text !== undefined) out.text = node.text;
	if (node.label !== undefined) out.label = node.label;
	return out;
}

/** The user's style attributes with the file's say on `keys`. */
function mergeStyle(
	before: Record<string, string> | undefined,
	fresh: Record<string, string> | undefined,
	keys: string[]
): Record<string, string> | undefined {
	const merged: Record<string, string> = { ...before };
	for (const key of keys) {
		if (fresh?.[key] !== undefined) merged[key] = fresh[key];
		else delete merged[key];
	}
	for (const [key, value] of Object.entries(fresh ?? {})) if (!(key in merged)) merged[key] = value;
	return Object.keys(merged).length ? merged : undefined;
}

function encompass(group: CanvasNode, members: CanvasNode[]): Pick<CanvasNode, "x" | "y" | "width" | "height"> {
	const left = Math.min(group.x, ...members.map((m) => m.x - GROUP_PADDING));
	const top = Math.min(group.y, ...members.map((m) => m.y - GROUP_PADDING));
	const right = Math.max(group.x + group.width, ...members.map((m) => m.x + m.width + GROUP_PADDING));
	const bottom = Math.max(group.y + group.height, ...members.map((m) => m.y + m.height + GROUP_PADDING));
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/** How far the user's canvas sits from a fresh layout, by the cards both have. */
function layoutShift(fresh: CanvasData, old: Map<string, CanvasNode>): { x: number; y: number } {
	const shifts = fresh.nodes.filter((n) => old.has(n.id)).map((n) => ({ x: old.get(n.id)!.x - n.x, y: old.get(n.id)!.y - n.y }));
	if (!shifts.length) return { x: 0, y: 0 };
	return {
		x: shifts.reduce((sum, s) => sum + s.x, 0) / shifts.length,
		y: shifts.reduce((sum, s) => sum + s.y, 0) / shifts.length,
	};
}

/** Places a new card relative to a neighbour the user already placed, so it lands near it. */
function anchorShift(
	id: string,
	fresh: Layout,
	old: Map<string, CanvasNode>,
	freshById: Map<string, CanvasNode>
): { x: number; y: number } | null {
	const neighbours = [
		...fresh.canvas.edges.filter((e) => e.toNode === id).map((e) => e.fromNode),
		...fresh.canvas.edges.filter((e) => e.fromNode === id).map((e) => e.toNode),
		...[...fresh.parents].filter(([, parent]) => parent === id).map(([child]) => child),
	];
	for (const neighbour of neighbours) {
		const before = old.get(neighbour);
		const now = freshById.get(neighbour);
		if (before && now) return { x: before.x - now.x, y: before.y - now.y };
	}
	return null;
}

/** Obsidian's own layout, one card or line per row, so its next save changes nothing. */
export function serialize(canvas: CanvasData): string {
	const rows = (items: unknown[]) => items.map((item) => "\t\t" + JSON.stringify(item)).join(",\n");
	const { nodes, edges, ...rest } = canvas;
	const extra = Object.entries(rest).map(([key, value]) => `,\n\t${JSON.stringify(key)}:${JSON.stringify(value)}`);
	return `{\n\t"nodes":[\n${rows(nodes)}\n\t],\n\t"edges":[\n${rows(edges)}\n\t]${extra.join("")}\n}`;
}

/** The canvas as text with sorted keys, so two canvases compare by content. */
export function canonical(value: unknown): string {
	return JSON.stringify(value, (_, v) =>
		v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v
	);
}
