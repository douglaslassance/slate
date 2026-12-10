/** Lays a flowchart out with ELK, from the size each card takes, in absolute coordinates. */

import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkEdgeSection, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import type { FlowEdge, Flowchart } from "./mermaid-flowchart.ts";

export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface Point {
	x: number;
	y: number;
}

export interface Size {
	width: number;
	height: number;
}

export interface RoutedEdge {
	edge: FlowEdge;
	points: Point[];
	label: Box | null;
}

export interface ChartLayout {
	nodes: Map<string, Box>;
	groups: Map<string, Box>;
	edges: RoutedEdge[];
	size: Size;
}

export type Side = "NORTH" | "EAST" | "SOUTH" | "WEST";

/** A socket a line plugs into, on a side of its card, at a point measured from the card's top left corner. */
export interface Port {
	id: string;
	side: Side;
	x: number;
	y: number;
}

export interface LayoutOptions {
	/** Room at the top of a group, inside its box. */
	groupHeader: number;
	groupPadding: number;
	/** The height of the title drawn at the top of a group, inside its box, below its header room. */
	groupTitle?: (id: string) => number | undefined;
	labelSize?: (text: string) => Size;
	/** Each card's sockets, which its lines then plug into rather than anywhere on its border. */
	ports?: Map<string, Port[]>;
	/** The socket ids each line leaves and enters by, by its place in the chart, when it plugs into sockets. */
	ends?: ({ from: string; to: string } | null)[];
}

/** The sides a card takes its lines in by and sends them out by, as the chart runs. */
export const FLOW_SIDES: Record<Flowchart["direction"], { in: Side; out: Side }> = {
	TB: { in: "NORTH", out: "SOUTH" },
	BT: { in: "SOUTH", out: "NORTH" },
	LR: { in: "WEST", out: "EAST" },
	RL: { in: "EAST", out: "WEST" },
};

const DIRECTIONS = { TB: "DOWN", BT: "UP", LR: "RIGHT", RL: "LEFT" } as const;

export async function layoutChart(
	chart: Flowchart,
	sizeOf: (id: string) => Size,
	options: LayoutOptions
): Promise<ChartLayout> {
	const { groupHeader, groupPadding } = options;
	const top = (id: string) => {
		const title = options.groupTitle?.(id);
		return groupHeader + (title ? title + groupPadding : 0);
	};
	const children = (parent: string | null): ElkNode[] => [
		...[...chart.subgraphs.values()]
			.filter((s) => s.parent === parent)
			.map((s) => ({
				id: s.id,
				layoutOptions: {
					"elk.padding": `[top=${top(s.id)},left=${groupPadding},bottom=${groupPadding},right=${groupPadding}]`,
				},
				children: children(s.id),
			})),
		...[...chart.nodes.values()]
			.filter((n) => (chart.parents.get(n.id) ?? null) === parent)
			.map((n) => {
				const ports = options.ports?.get(n.id);
				if (!ports?.length) return { id: n.id, ...sizeOf(n.id) };
				return {
					id: n.id,
					...sizeOf(n.id),
					layoutOptions: { "elk.portConstraints": "FIXED_POS" },
					ports: ports.map((port) => ({
						id: port.id,
						x: port.x,
						y: port.y,
						width: 0,
						height: 0,
						layoutOptions: { "elk.port.side": port.side },
					})),
				};
			}),
	];

	const edges: ElkExtendedEdge[] = chart.edges.map((edge, i) => ({
		id: `e${i}`,
		sources: [options.ends?.[i]?.from ?? edge.from],
		targets: [options.ends?.[i]?.to ?? edge.to],
		labels: edge.label && options.labelSize ? [{ text: edge.label, ...options.labelSize(edge.label) }] : [],
	}));

	const graph: ElkNode = {
		id: "root",
		layoutOptions: {
			"elk.algorithm": "layered",
			"elk.direction": DIRECTIONS[chart.direction],
			"elk.hierarchyHandling": "INCLUDE_CHILDREN",
			"elk.edgeRouting": "ORTHOGONAL",
			"elk.spacing.nodeNode": "40",
			"elk.layered.spacing.nodeNodeBetweenLayers": "64",
			"elk.spacing.edgeNode": "24",
			"elk.spacing.edgeEdge": "16",
			"elk.edgeLabels.placement": "CENTER",
			"elk.json.edgeCoords": "ROOT",
			"elk.padding": "[top=12,left=12,bottom=12,right=12]",
		},
		children: children(null),
		edges,
	};

	const laid = await new ELK().layout(graph);
	const nodes = new Map<string, Box>();
	const groups = new Map<string, Box>();
	const walk = (list: ElkNode[] | undefined, ox: number, oy: number) => {
		for (const child of list ?? []) {
			const box = { x: ox + (child.x ?? 0), y: oy + (child.y ?? 0), width: child.width ?? 0, height: child.height ?? 0 };
			if (chart.subgraphs.has(child.id)) {
				groups.set(child.id, box);
				walk(child.children, box.x, box.y);
			} else {
				nodes.set(child.id, box);
			}
		}
	};
	walk(laid.children, 0, 0);

	const routed: RoutedEdge[] = [];
	const laidEdges = new Map<string, ElkExtendedEdge>();
	collectEdges(laid, laidEdges);
	chart.edges.forEach((edge, i) => {
		const out = laidEdges.get(`e${i}`);
		const section: ElkEdgeSection | undefined = out?.sections?.[0];
		if (!section) return;
		const label = out?.labels?.[0];
		routed.push({
			edge,
			points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint],
			label: label ? { x: label.x ?? 0, y: label.y ?? 0, width: label.width ?? 0, height: label.height ?? 0 } : null,
		});
	});

	return { nodes, groups, edges: routed, size: { width: laid.width ?? 0, height: laid.height ?? 0 } };
}

/** ELK may move an edge into the deepest node holding both its ends. */
function collectEdges(node: ElkNode, out: Map<string, ElkExtendedEdge>): void {
	for (const edge of node.edges ?? []) out.set(edge.id, edge);
	for (const child of node.children ?? []) collectEdges(child, out);
}

/** Where a line crosses another, as the distance from the start of one of its segments. */
export interface Crossing {
	segment: number;
	at: number;
}

/** Where a line crosses others, and the radius of the arc it jumps them with. */
export interface Hops {
	at: Crossing[];
	radius: number;
}

// Pixels a crossing keeps from the end of either segment, so lines that only touch never hop.
const TOUCH = 0.5;

/** Where each line crosses the lines drawn before it, which it jumps since it is drawn over them. */
export function crossings(lines: Point[][]): Crossing[][] {
	return lines.map((line, top) => {
		const found: Crossing[] = [];
		for (let segment = 0; segment < line.length - 1; segment++) {
			for (const under of lines.slice(0, top)) {
				for (let i = 0; i < under.length - 1; i++) {
					const at = intersection(line[segment], line[segment + 1], under[i], under[i + 1]);
					if (at !== null) found.push({ segment, at });
				}
			}
		}
		return found.sort((a, b) => a.segment - b.segment || a.at - b.at);
	});
}

/** How far along `a1`, `a2` it crosses `b1`, `b2`, or null when they only touch or never meet. */
function intersection(a1: Point, a2: Point, b1: Point, b2: Point): number | null {
	const r = { x: a2.x - a1.x, y: a2.y - a1.y };
	const s = { x: b2.x - b1.x, y: b2.y - b1.y };
	const denominator = cross(r, s);
	if (Math.abs(denominator) < 1e-9) return null;
	const q = { x: b1.x - a1.x, y: b1.y - a1.y };
	const t = cross(q, s) / denominator;
	const u = cross(q, r) / denominator;
	const [lengthA, lengthB] = [Math.hypot(r.x, r.y), Math.hypot(s.x, s.y)];
	const inside = (f: number, length: number) => f * length > TOUCH && f * length < length - TOUCH;
	return inside(t, lengthA) && inside(u, lengthB) ? t * lengthA : null;
}

function cross(a: Point, b: Point): number {
	return a.x * b.y - a.y * b.x;
}

/** An SVG path through `points`, its corners rounded by up to `radius`, jumping each of `hops` with an arc. */
export function roundedPath(points: Point[], radius: number, hops: Hops = { at: [], radius: 0 }): string {
	if (points.length < 2) return "";
	const last = points.length - 1;
	const corners = points.map((corner, i) => {
		if (i === 0 || i === last) return 0;
		const before = distance(points[i - 1], corner);
		// A corner tightens to leave a whole hop's room for a crossing beside it.
		const beside = hops.at
			.filter((c) => c.segment === i - 1 || c.segment === i)
			.map((c) => (c.segment === i ? c.at : before - c.at) - hops.radius);
		return Math.max(0, Math.min(radius, before / 2, distance(corner, points[i + 1]) / 2, ...beside));
	});
	const parts = [`M${points[0].x},${points[0].y}`];
	for (let segment = 0; segment < last; segment++) {
		const [from, to] = [points[segment], points[segment + 1]];
		const length = distance(from, to);
		// A line's own ends keep a hop's width clear, room for an arrowhead.
		const clear = (end: number, corner: number) => (end === 0 || end === last ? 2 * hops.radius : corner);
		const start = clear(segment, corners[segment]);
		const end = length - clear(segment + 1, corners[segment + 1]);
		const at = hops.at.filter((c) => c.segment === segment && c.at > start && c.at < end).map((c) => c.at);
		for (const [a, b] of hopSpans(at, hops.radius, start, end)) {
			const [p, q] = [toward(from, to, a), toward(from, to, b)];
			parts.push(`L${round(p.x)},${round(p.y)}`, `A${round((b - a) / 2)},${hops.radius} 0 0 ${bulge(from, to)} ${round(q.x)},${round(q.y)}`);
		}
		if (segment + 1 === last) {
			parts.push(`L${to.x},${to.y}`);
			continue;
		}
		const next = points[segment + 2];
		const a = toward(to, from, corners[segment + 1]);
		const b = toward(to, next, corners[segment + 1]);
		parts.push(`L${a.x},${a.y}`, `Q${to.x},${to.y} ${b.x},${b.y}`);
	}
	return parts.join(" ");
}

/** The stretches a segment jumps, hops nearer than a radius merged and each cut to fit between `start` and `end`. */
function hopSpans(at: number[], radius: number, start: number, end: number): [number, number][] {
	const spans: [number, number][] = [];
	for (const crossing of at) {
		const span: [number, number] = [crossing - radius, crossing + radius];
		const previous = spans[spans.length - 1];
		if (previous && span[0] - previous[1] < radius) previous[1] = span[1];
		else spans.push(span);
	}
	return spans
		.map(([a, b]): [number, number] => [Math.max(a, start), Math.min(b, end)])
		.filter(([a, b]) => b - a >= radius);
}

/** The arc's sweep flag that bows a hop up, or left on a vertical segment, whichever way the line runs. */
function bulge(from: Point, to: Point): 0 | 1 {
	const dx = to.x - from.x;
	return dx > 1e-9 || (Math.abs(dx) <= 1e-9 && to.y < from.y) ? 1 : 0;
}

function round(value: number): number {
	return Math.round(value * 100) / 100;
}

function distance(a: Point, b: Point): number {
	return Math.hypot(b.x - a.x, b.y - a.y);
}

function toward(from: Point, to: Point, length: number): Point {
	const d = distance(from, to) || 1;
	return { x: from.x + ((to.x - from.x) * length) / d, y: from.y + ((to.y - from.y) * length) / d };
}
