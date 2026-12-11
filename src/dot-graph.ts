/**
 * Graphviz DOT reader, for drawing a .gv file with the same cards and layout as a Mermaid flowchart.
 *
 * It reads only what Graphviz itself does. A node shows its `label`, or else its id, as plain text, and a cluster
 * becomes a group titled by its `label`. An arrow's end may name a port, `a -> b:in`, which the card draws as a
 * socket.
 */

import { parse } from "ts-graphviz/ast";
import type { Direction, FlowEdge, FlowNode, Flowchart } from "./mermaid-flowchart.ts";

export const DOT_EXTENSIONS = ["gv", "dot"];

const DIRECTIONS: Record<string, Direction> = { TB: "TB", BT: "BT", LR: "LR", RL: "RL" };

// The sides of a node an arrow may name in place of a port, which a card has no use for.
const COMPASS = new Set(["n", "ne", "e", "se", "s", "sw", "w", "nw", "c", "_"]);

type Attributes = Record<string, string>;

// The AST statements this reader walks, as ts-graphviz shapes them.
interface Literal {
	value: string;
}
interface Statement {
	type: string;
	id?: Literal;
	key?: Literal;
	value?: Literal;
	kind?: "Graph" | "Edge" | "Node";
	port?: Literal;
	targets?: Statement[];
	children: Statement[];
}

export function isDotFile(extension: string): boolean {
	return DOT_EXTENSIONS.includes(extension.toLowerCase());
}

export function parseDot(source: string): Flowchart {
	const root = parse(source) as unknown as Statement;
	const graph = root.children.find((child) => child.type === "Graph");
	if (!graph) throw new Error("The file holds no graph.");
	const chart: Flowchart = {
		direction: "TB",
		nodes: new Map(),
		subgraphs: new Map(),
		parents: new Map(),
		edges: [],
		classDefs: new Map(),
	};
	const directed = (graph as unknown as { directed: boolean }).directed;
	let anonymous = 0;

	const mention = (id: string, stack: string[]): FlowNode => {
		let node = chart.nodes.get(id);
		if (!node) {
			node = { id, label: id, markdown: false, classes: [], style: {} };
			chart.nodes.set(id, node);
		}
		const parent = stack[stack.length - 1];
		if (parent && !chart.parents.has(id)) chart.parents.set(id, parent);
		return node;
	};

	const walk = (scope: Statement, stack: string[], defaults: { node: Attributes; edge: Attributes }): Attributes => {
		const own: Attributes = {};
		const node = { ...defaults.node };
		const edge = { ...defaults.edge };
		for (const statement of scope.children) {
			switch (statement.type) {
				case "Attribute":
					own[statement.key!.value] = statement.value!.value;
					break;
				case "AttributeList":
					if (statement.kind === "Node") Object.assign(node, attributes(statement));
					else if (statement.kind === "Edge") Object.assign(edge, attributes(statement));
					else Object.assign(own, attributes(statement));
					break;
				case "Node": {
					const found = mention(statement.id!.value, stack);
					card(found, { ...node, ...attributes(statement) });
					break;
				}
				case "Edge": {
					const ends = statement.targets!.map((target) =>
						refs(target).map((ref) => ({ id: mention(ref.id, stack).id, port: ref.port }))
					);
					const given = { ...edge, ...attributes(statement) };
					for (let i = 0; i + 1 < ends.length; i++) {
						for (const from of ends[i]) for (const to of ends[i + 1]) chart.edges.push(link(from, to, given, directed));
					}
					break;
				}
				case "Subgraph": {
					const id = statement.id?.value ?? `subgraph-${++anonymous}`;
					const parent = stack[stack.length - 1] ?? null;
					chart.subgraphs.set(id, { id, title: id, text: `### ${id}`, parent });
					chart.nodes.delete(id);
					const group = walk(statement, [...stack, id], { node, edge });
					const title = lines(group.label ?? id).replace(/\s+/g, " ").trim();
					const text = `### ${title}`;
					chart.subgraphs.set(id, { id, title, text, parent });
					break;
				}
			}
		}
		return own;
	};

	const top = walk(graph, [], { node: {}, edge: {} });
	chart.direction = DIRECTIONS[(top.rankdir ?? "TB").toUpperCase()] ?? "TB";
	return chart;
}

function attributes(statement: Statement): Attributes {
	const out: Attributes = {};
	for (const child of statement.children) if (child.type === "Attribute") out[child.key!.value] = child.value!.value;
	return out;
}

interface End {
	id: string;
	port?: string;
}

function refs(target: Statement): End[] {
	if (target.type === "NodeRef") return [{ id: target.id!.value, port: port(target.port?.value) }];
	return target.children.flatMap(refs);
}

/** A port as written, or nothing for a compass point, which names a side rather than a socket. */
function port(value: string | undefined): string | undefined {
	const name = value?.split(":")[0];
	return name && !COMPASS.has(name) ? name : undefined;
}

/** The node's look, from the attributes Graphviz draws it with. */
function card(node: FlowNode, a: Attributes): void {
	if (a.color) node.style.stroke = a.color;
	if (a.fillcolor) node.style.fill = a.fillcolor;
	if (a.style?.includes("dashed")) node.style["stroke-dasharray"] = "4";
	if (a.label !== undefined) node.label = lines(a.label);
}

/** A label with Graphviz's line breaks, `\\n`, `\\l` and `\\r`, as new lines, none left trailing. */
function lines(label: string): string {
	return label.replace(/\\[nlr]/g, "\n").replace(/\n+$/, "");
}

function link(from: End, to: End, a: Attributes, directed: boolean): FlowEdge {
	const style = a.style ?? "";
	const line: FlowEdge["line"] = /invis/.test(style)
		? "invisible"
		: /dotted|dashed/.test(style)
			? "dotted"
			: /bold/.test(style) || Number(a.penwidth) > 1
				? "thick"
				: "solid";
	const dir = a.dir ?? (directed ? "forward" : "none");
	const fromPort = from.port ?? port(a.tailport);
	const toPort = to.port ?? port(a.headport);
	return {
		from: from.id,
		to: to.id,
		label: a.label ?? "",
		line,
		arrowStart: dir === "back" || dir === "both",
		arrowEnd: dir === "forward" || dir === "both",
		...(fromPort ? { fromPort } : {}),
		...(toPort ? { toPort } : {}),
	};
}
