/**
 * Colours Mermaid source for the view's source mode.
 *
 * One pass over every dialect rather than a grammar per diagram: comments,
 * strings, the words that open a diagram or a block, and the link arrows.
 * Anything it does not know stays plain text, so a diagram Mermaid grows
 * later still reads.
 */

export type TokenKind = "comment" | "string" | "keyword" | "arrow" | "punctuation" | "text";

export interface Token {
	kind: TokenKind;
	text: string;
}

const KEYWORDS = new Set([
	"flowchart",
	"graph",
	"subgraph",
	"end",
	"direction",
	"classDef",
	"class",
	"style",
	"linkStyle",
	"click",
	"href",
	"call",
	"sequenceDiagram",
	"participant",
	"actor",
	"activate",
	"deactivate",
	"note",
	"over",
	"loop",
	"alt",
	"else",
	"opt",
	"par",
	"and",
	"rect",
	"critical",
	"option",
	"break",
	"autonumber",
	"stateDiagram",
	"stateDiagram-v2",
	"classDiagram",
	"erDiagram",
	"journey",
	"gantt",
	"pie",
	"mindmap",
	"timeline",
	"gitGraph",
	"quadrantChart",
	"requirementDiagram",
	"sankey-beta",
	"xychart-beta",
	"title",
	"section",
	"dateFormat",
	"axisFormat",
	"excludes",
	"accTitle",
	"accDescr",
	"TB",
	"TD",
	"BT",
	"RL",
	"LR",
]);

// Sticky, so each is tried at the cursor and the first to match wins.
const RULES: [TokenKind, RegExp][] = [
	["comment", /%%\{[\s\S]*?\}%%|%%[^\n]*/y],
	["string", /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/y],
	// An edge label between pipes, which is text rather than two brackets.
	["string", /\|[^|\n]*\|/y],
	["arrow", /<?(?:-{1,2}>>?|[-=.~]{2,}[>ox|)]?|-{1,2}[)x])/y],
	// A hyphen only carries on a word when a word follows, so `A-->B` keeps its arrow.
	["text", /[A-Za-z_]\w*(?:-\w+)*/y],
	["punctuation", /[[\]{}():;,&@]/y],
	["text", /\s+|[\s\S]/y],
];

/** The source as tokens, one array per line, for a view that draws a line at a time. */
export function highlight(source: string): Token[][] {
	const lines: Token[][] = [[]];
	for (const token of tokenize(source)) {
		const parts = token.text.split("\n");
		for (const [index, part] of parts.entries()) {
			if (index > 0) lines.push([]);
			if (!part) continue;
			const line = lines[lines.length - 1];
			const last = line[line.length - 1];
			if (last && last.kind === token.kind) last.text += part;
			else line.push({ kind: token.kind, text: part });
		}
	}
	return lines;
}

function tokenize(source: string): Token[] {
	const tokens: Token[] = [];
	let at = 0;
	while (at < source.length) {
		let matched = false;
		for (const [kind, pattern] of RULES) {
			pattern.lastIndex = at;
			const text = pattern.exec(source)?.[0];
			if (!text) continue;
			tokens.push({ kind: kind === "text" && KEYWORDS.has(text) ? "keyword" : kind, text });
			at += text.length;
			matched = true;
			break;
		}
		if (!matched) tokens.push({ kind: "text", text: source[at++] });
	}
	return tokens;
}
