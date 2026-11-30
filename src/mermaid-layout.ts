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

export interface LayoutOptions {
	/** Room at the top of a group, inside its box. */
	groupHeader: number;
	groupPadding: number;
	/** Room above a group's box for a title drawn outside it. */
	groupTitle?: number;
	labelSize?: (text: string) => Size;
}

const DIRECTIONS = { TB: "DOWN", BT: "UP", LR: "RIGHT", RL: "LEFT" } as const;

export async function layoutChart(
	chart: Flowchart,
	sizeOf: (id: string) => Size,
	options: LayoutOptions
): Promise<ChartLayout> {
	const { groupHeader, groupPadding } = options;
	const title = options.groupTitle ?? 0;
	const hasGroupChild = (id: string) => [...chart.subgraphs.values()].some((s) => s.parent === id);
	const children = (parent: string | null): ElkNode[] => [
		...[...chart.subgraphs.values()]
			.filter((s) => s.parent === parent)
			.map((s) => ({
				id: s.id,
				layoutOptions: {
					"elk.padding": `[top=${groupHeader + (hasGroupChild(s.id) ? title : 0)},left=${groupPadding},bottom=${groupPadding},right=${groupPadding}]`,
				},
				children: children(s.id),
			})),
		...[...chart.nodes.values()]
			.filter((n) => (chart.parents.get(n.id) ?? null) === parent)
			.map((n) => ({ id: n.id, ...sizeOf(n.id) })),
	];

	const edges: ElkExtendedEdge[] = chart.edges.map((edge, i) => ({
		id: `e${i}`,
		sources: [edge.from],
		targets: [edge.to],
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
			"elk.padding": `[top=${12 + title},left=12,bottom=12,right=12]`,
			...(title ? { "elk.layered.spacing.nodeNodeBetweenLayers": String(64 + title) } : {}),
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

/** An SVG path through `points`, its corners rounded by up to `radius`. */
export function roundedPath(points: Point[], radius: number): string {
	if (points.length < 2) return "";
	const parts = [`M${points[0].x},${points[0].y}`];
	for (let i = 1; i < points.length - 1; i++) {
		const [prev, corner, next] = [points[i - 1], points[i], points[i + 1]];
		const r = Math.min(radius, distance(prev, corner) / 2, distance(corner, next) / 2);
		const a = toward(corner, prev, r);
		const b = toward(corner, next, r);
		parts.push(`L${a.x},${a.y}`, `Q${corner.x},${corner.y} ${b.x},${b.y}`);
	}
	const last = points[points.length - 1];
	parts.push(`L${last.x},${last.y}`);
	return parts.join(" ");
}

function distance(a: Point, b: Point): number {
	return Math.hypot(b.x - a.x, b.y - a.y);
}

function toward(from: Point, to: Point, length: number): Point {
	const d = distance(from, to) || 1;
	return { x: from.x + ((to.x - from.x) * length) / d, y: from.y + ((to.y - from.y) * length) / d };
}
