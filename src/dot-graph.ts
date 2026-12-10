/**
 * Graphviz DOT reader, for drawing a .gv file with the same cards and layout as a Mermaid flowchart.
 *
 * A node with a `label` shows it as Markdown. One without builds its card from `kind`, `title`, `path` or `tool`,
 * `text` and `command`, the attributes a pipeline diagram gives each step and file. A subgraph becomes a group
 * titled by its `title`, or its `label`, with its `text` under it. An arrow's end may name a port, `a -> b:in`,
 * which the card draws as a socket, and a node's `type`, or else its `path`'s extension, colours the sockets it
 * plugs into.
 */

import { parse } from "ts-graphviz/ast";
import type { Direction, FlowEdge, FlowNode, Flowchart } from "./mermaid-flowchart.ts";

export const DOT_EXTENSIONS = ["gv", "dot"];

// The icon and border a card takes from its kind.
const KINDS: Record<string, { icon: string; stroke?: string }> = {
	file: { icon: "📄" },
	local: { icon: "💻", stroke: "#22c55e" },
	cloud: { icon: "☁️", stroke: "#3b82f6" },
	manual: { icon: "✋" },
};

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
	for (const [kind, { stroke }] of Object.entries(KINDS)) if (stroke) chart.classDefs.set(kind, { stroke });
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
					const title = (group.title ?? group.label ?? id).replace(/\s+/g, " ").trim();
					const text = [`### ${title}`, group.text].filter(Boolean).join("\n");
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

/** The card's Markdown, its label as given or else built from a pipeline node's attributes. */
function card(node: FlowNode, a: Attributes): void {
	const type = a.type ?? extension(a.path);
	if (type) node.type = type;
	if (a.color) node.style.stroke = a.color;
	if (a.fillcolor) node.style.fill = a.fillcolor;
	if (a.style?.includes("dashed")) node.style["stroke-dasharray"] = "4";
	if (a.label !== undefined) {
		node.label = a.label;
		node.markdown = true;
		return;
	}
	if (a.title === undefined && a.kind === undefined) return;
	const kind = KINDS[a.kind ?? ""];
	if (kind && a.kind && !node.classes.includes(a.kind)) node.classes.push(a.kind);
	const lines = [`### ${[kind?.icon, a.title ?? node.id].filter(Boolean).join(" ")}`];
	const pill = a.path ?? a.tool;
	if (pill) lines.push(`\`${pill}\``);
	if (a.text || a.command) lines.push("", "---");
	if (a.text) lines.push(a.text);
	if (a.command) lines.push("```bash", ...dedent(a.command), "```");
	node.label = lines.join("\n");
	node.markdown = true;
}

/** The extension of a path's last part, lowercased, or nothing for a folder. */
function extension(path: string | undefined): string | undefined {
	const name = path?.split("/").pop() ?? "";
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : undefined;
}

/** A multi-line value's lines, each without the indent the file gave it. */
function dedent(value: string): string[] {
	return value.split("\n").map((line) => line.trim());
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
