/**
 * Mermaid flowchart parser, for turning a .mmd file into a canvas.
 *
 * Covers the flowchart syntax people write by hand: node shapes, quoted and
 * Markdown labels, chained and `&` links with their text, subgraphs, and
 * classes. Anything else (click handlers, link styles, the `@{}` shape syntax)
 * is skipped rather than rejected, since the canvas has no use for it.
 */

export type Direction = "TB" | "BT" | "LR" | "RL";

/** Which way the reader wants diagrams to run, or `file` for the way each file says. */
export type DiagramDirection = "file" | "TB" | "LR";

/** The chart turned to run the way the reader wants, when they want one. */
export function orient<T extends Flowchart | null>(chart: T, direction: DiagramDirection): T {
	if (chart && direction !== "file") chart.direction = direction;
	return chart;
}

export interface FlowNode {
	id: string;
	label: string;
	markdown: boolean;
	classes: string[];
	style: Record<string, string>;
	/** What the node holds, like a file's extension, which colours the sockets it plugs into. */
	type?: string;
}

export interface FlowSubgraph {
	id: string;
	/** One line, as a canvas labels its groups. */
	title: string;
	/** Markdown drawn at the top of the group, its first line the title. */
	text: string;
	parent: string | null;
}

export interface FlowEdge {
	from: string;
	to: string;
	label: string;
	line: "solid" | "dotted" | "thick" | "invisible";
	arrowStart: boolean;
	arrowEnd: boolean;
	/** The socket the line leaves its first node by, or the node itself when unnamed. */
	fromPort?: string;
	/** The socket the line enters its second node by, or the node itself when unnamed. */
	toPort?: string;
}

export interface Flowchart {
	direction: Direction;
	nodes: Map<string, FlowNode>;
	subgraphs: Map<string, FlowSubgraph>;
	/** The subgraph each node sits in, by the first subgraph it was mentioned in. */
	parents: Map<string, string>;
	edges: FlowEdge[];
	classDefs: Map<string, Record<string, string>>;
}

export class NotAFlowchartError extends Error {}

const ID = /[\p{L}\p{N}_]+/uy;
// Longest openers first, so `((` is not read as `(`.
const SHAPES: [string, string[]][] = [
	["(((", [")))"]],
	["((", ["))"]],
	["([", ["])"]],
	["[[", ["]]"]],
	["[(", [")]"]],
	["[/", ["/]", "\\]"]],
	["[\\", ["\\]", "/]"]],
	["{{", ["}}"]],
	["[", ["]"]],
	["(", [")"]],
	["{", ["}"]],
	[">", ["]"]],
];
const TEXT_LINK = /(<?)(--|==|-\.)\s+(.+?)\s+(-{2,}>|={2,}>|\.-+>|-{3,}|={3,}|\.-+)(?=[\s\p{L}\p{N}_]|$)/uy;
const LINK = /(<?)(-{2,}|={2,}|-\.+-|~~~)(>|x(?=\s)|o(?=\s))?/y;
const PIPE_LABEL = /\s*\|([^|]*)\|/y;

export function parseFlowchart(source: string): Flowchart {
	const chart: Flowchart = {
		direction: "TB",
		nodes: new Map(),
		subgraphs: new Map(),
		parents: new Map(),
		edges: [],
		classDefs: new Map(),
	};
	const stack: string[] = [];
	let sawHeader = false;
	let anonymous = 0;

	for (const statement of statements(source)) {
		if (!sawHeader) {
			const header = statement.match(/^(flowchart|graph)(?:\s+(TB|TD|BT|LR|RL))?\b/i);
			if (!header) throw new NotAFlowchartError("Only flowcharts (graph or flowchart) can become canvases.");
			const dir = (header[2] ?? "TB").toUpperCase();
			chart.direction = (dir === "TD" ? "TB" : dir) as Direction;
			sawHeader = true;
			continue;
		}

		let m: RegExpMatchArray | null;
		if ((m = statement.match(/^subgraph\s+([\s\S]*)$/))) {
			const { id, title, text } = subgraphHeader(m[1], () => `subgraph-${++anonymous}`);
			const parent = stack[stack.length - 1] ?? null;
			chart.subgraphs.set(id, { id, title, text, parent });
			chart.nodes.delete(id);
			stack.push(id);
		} else if (statement === "end") {
			stack.pop();
		} else if ((m = statement.match(/^classDef\s+([\w,]+)\s+(.+)$/))) {
			for (const name of m[1].split(",")) chart.classDefs.set(name, properties(m[2]));
		} else if ((m = statement.match(/^class\s+([\w,\s]+?)\s+(\w+)$/))) {
			for (const id of m[1].split(/\s*,\s*/)) node(chart, id, []).classes.push(m[2]);
		} else if ((m = statement.match(/^style\s+(\w+)\s+(.+)$/))) {
			if (!chart.subgraphs.has(m[1])) Object.assign(node(chart, m[1], []).style, properties(m[2]));
		} else if (/^(direction|click|linkStyle|accTitle|accDescr|title)\b/.test(statement)) {
			continue;
		} else {
			chain(chart, statement, stack);
		}
	}
	if (!sawHeader) throw new NotAFlowchartError("The file is empty.");
	return chart;
}

/** One statement per line or `;`, without comments, init directives or front matter. */
function statements(source: string): string[] {
	const text = source.replace(/^\s*---\n[\s\S]*?\n---\s*\n/, "").replace(/%%\{[\s\S]*?\}%%/g, "");
	const out: string[] = [];
	for (const raw of text.split("\n")) {
		const line = raw.replace(/%%.*$/, "").trim();
		// A Markdown label can hold a newline, blank lines too, so a statement with an open "` waits for its close.
		if (out.length && (out[out.length - 1].match(/"`/g)?.length ?? 0) > (out[out.length - 1].match(/`"/g)?.length ?? 0)) {
			out[out.length - 1] += "\n" + raw.trim();
			continue;
		}
		if (!line) continue;
		out.push(...splitOutsideQuotes(line));
	}
	return out;
}

function splitOutsideQuotes(line: string): string[] {
	const parts: string[] = [];
	let current = "";
	let quoted = false;
	for (const ch of line) {
		if (ch === '"') quoted = !quoted;
		if (ch === ";" && !quoted) {
			if (current.trim()) parts.push(current.trim());
			current = "";
		} else current += ch;
	}
	if (current.trim()) parts.push(current.trim());
	return parts;
}

function subgraphHeader(rest: string, fallback: () => string): { id: string; title: string; text: string } {
	const text = rest.trim();
	let m: RegExpMatchArray | null;
	if ((m = text.match(/^([\p{L}\p{N}_]+)\s*\[([\s\S]*)\]$/u))) return { id: m[1], ...groupLabel(m[2]) };
	if (/^"[\s\S]*"$/.test(text)) return { id: fallback(), ...groupLabel(text) };
	if (/^[\p{L}\p{N}_]+$/u.test(text)) return { id: text, ...groupLabel(text) };
	return { id: fallback(), ...groupLabel(text) };
}

/** A group's one line title and its Markdown, a plain label drawn as a heading. */
function groupLabel(raw: string): { title: string; text: string } {
	const { text, markdown } = unquote(raw);
	if (!markdown) {
		const title = text.replace(/\n/g, " ");
		return { title, text: `### ${escapeMarkdown(title)}` };
	}
	return { title: text.split("\n")[0].replace(/^#{1,6}\s+/, "").trim(), text };
}

function properties(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const part of text.replace(/;$/, "").split(",")) {
		const [key, ...value] = part.split(":");
		if (key && value.length) out[key.trim()] = value.join(":").trim();
	}
	return out;
}

function node(chart: Flowchart, id: string, stack: string[]): FlowNode {
	let existing = chart.nodes.get(id);
	if (!existing) {
		existing = { id, label: id, markdown: false, classes: [], style: {} };
		chart.nodes.set(id, existing);
	}
	const parent = stack[stack.length - 1];
	if (parent && !chart.parents.has(id) && !chart.subgraphs.has(id)) chart.parents.set(id, parent);
	return existing;
}

/** A statement of nodes joined by links, such as `a & b --> c -.-> d`. */
function chain(chart: Flowchart, statement: string, stack: string[]): void {
	let pos = 0;
	let previous: string[] | null = null;
	let link: Omit<FlowEdge, "from" | "to"> | null = null;

	while (pos < statement.length) {
		const group: string[] = [];
		for (;;) {
			pos = skipSpace(statement, pos);
			const read = readNode(chart, statement, pos, stack);
			if (!read) return;
			group.push(read.id);
			pos = skipSpace(statement, read.end);
			if (statement[pos] !== "&") break;
			pos++;
		}

		if (previous && link) {
			for (const from of previous) for (const to of group) chart.edges.push({ from, to, ...link });
		}
		previous = group;

		pos = skipSpace(statement, pos);
		if (pos >= statement.length) return;
		const read = readLink(statement, pos);
		if (!read) return;
		link = read.link;
		pos = read.end;
	}
}

function readNode(chart: Flowchart, text: string, pos: number, stack: string[]): { id: string; end: number } | null {
	ID.lastIndex = pos;
	const m = ID.exec(text);
	if (!m) return null;
	const id = m[0];
	let end = ID.lastIndex;
	const isSubgraph = chart.subgraphs.has(id);
	const target = isSubgraph ? null : node(chart, id, stack);

	for (const [open, closers] of SHAPES) {
		if (!text.startsWith(open, end)) continue;
		const start = end + open.length;
		let labelEnd = -1;
		let closer = "";
		if (text[start] === '"') {
			const quoteEnd = text.indexOf('"', start + 1);
			if (quoteEnd < 0) break;
			for (const c of closers) {
				const at = text.indexOf(c, quoteEnd + 1);
				if (at >= 0 && (labelEnd < 0 || at < labelEnd)) [labelEnd, closer] = [at, c];
			}
		} else {
			for (const c of closers) {
				const at = text.indexOf(c, start);
				if (at >= 0 && (labelEnd < 0 || at < labelEnd)) [labelEnd, closer] = [at, c];
			}
		}
		if (labelEnd < 0) break;
		if (target) {
			const label = unquote(text.slice(start, labelEnd));
			target.label = label.text;
			target.markdown = label.markdown;
		}
		end = labelEnd + closer.length;
		break;
	}

	const classMatch = /:::([\w-]+)/y;
	classMatch.lastIndex = end;
	const cls = classMatch.exec(text);
	if (cls) {
		target?.classes.push(cls[1]);
		end = classMatch.lastIndex;
	}
	return { id, end };
}

function readLink(text: string, pos: number): { link: Omit<FlowEdge, "from" | "to">; end: number } | null {
	TEXT_LINK.lastIndex = pos;
	let m = TEXT_LINK.exec(text);
	if (m) {
		const head = m[2];
		const tail = m[4];
		return {
			link: {
				label: m[3].trim(),
				line: head === "-." ? "dotted" : head === "==" ? "thick" : "solid",
				arrowStart: m[1] === "<",
				arrowEnd: tail.endsWith(">"),
			},
			end: TEXT_LINK.lastIndex,
		};
	}

	LINK.lastIndex = pos;
	m = LINK.exec(text);
	if (!m) return null;
	let end = LINK.lastIndex;
	const body = m[2];
	let label = "";
	PIPE_LABEL.lastIndex = end;
	const pipe = PIPE_LABEL.exec(text);
	if (pipe) {
		label = unquote(pipe[1]).text;
		end = PIPE_LABEL.lastIndex;
	}
	return {
		link: {
			label,
			line: body === "~~~" ? "invisible" : body.includes(".") ? "dotted" : body.startsWith("=") ? "thick" : "solid",
			arrowStart: m[1] === "<",
			arrowEnd: m[3] === ">",
		},
		end,
	};
}

function skipSpace(text: string, pos: number): number {
	while (pos < text.length && /\s/.test(text[pos])) pos++;
	return pos;
}

/** A label without its quotes, with Mermaid's line breaks and entities turned into text. */
function unquote(raw: string): { text: string; markdown: boolean } {
	let text = raw.trim();
	if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) text = text.slice(1, -1);
	if (text.startsWith("`") && text.endsWith("`") && text.length >= 2) {
		return { text: dedent(text.slice(1, -1)), markdown: true };
	}
	text = text
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/#quot;/g, '"')
		.replace(/#amp;/g, "&")
		.replace(/#lt;/g, "<")
		.replace(/#gt;/g, ">")
		.replace(/#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));
	return { text, markdown: false };
}

function dedent(text: string): string {
	const lines = text.split("\n");
	const indents = lines.slice(1).filter((l) => l.trim()).map((l) => l.match(/^\s*/)![0].length);
	const cut = indents.length ? Math.min(...indents) : 0;
	return [lines[0], ...lines.slice(1).map((l) => l.slice(cut))].join("\n").trim();
}

/**
 * The source with its Markdown labels cut down to what Mermaid draws: bold,
 * italics and line breaks. Headings become bold lines and code loses its
 * backticks, which would otherwise end the label and fail the whole diagram.
 */
export function mermaidSafe(source: string): string {
	return source.replace(/"`([\s\S]*?)`"/g, (_, label: string) => {
		const lines = label
			.split("\n")
			.filter((line) => !/^\s*```/.test(line))
			.map((line) => line.replace(/^(\s*)#{1,6}\s+(.*)$/, "$1**$2**").replace(/`([^`]*)`/g, "$1"));
		return '"`' + lines.join("\n") + '`"';
	});
}

/** A node's colour and border, from its classes and then its own `style`. */
export function appearance(chart: Flowchart, node: FlowNode): { color: string | null; dashed: boolean } {
	const style: Record<string, string> = {};
	for (const name of node.classes) Object.assign(style, chart.classDefs.get(name));
	Object.assign(style, node.style);
	return { color: hexColor(style.stroke) ?? hexColor(style.fill), dashed: Boolean(style["stroke-dasharray"]) };
}

function hexColor(value: string | undefined): string | null {
	const m = value?.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
	if (!m) return null;
	const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
	return `#${hex.toLowerCase()}`;
}

/** A Markdown label as written; a plain one with its first line as the card's title. */
export function cardText(node: FlowNode): string {
	if (node.markdown) return node.label;
	const [title, ...body] = node.label.split("\n").map((line) => escapeMarkdown(line.trim()));
	return [`**${title}**`, ...body].join("\n");
}

function escapeMarkdown(text: string): string {
	const escaped = text.replace(/([\\`*_[\]<>#|])/g, "\\$1");
	// A plain label line that reads as a list item stays a line of text.
	return escaped.replace(/^([-+]|\d+[.)])(\s)/, "\\$1$2");
}
