/**
 * Offline tests for the Mermaid source highlighter.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { type Token, highlight } from "../src/mermaid-highlight.ts";

function kinds(line: Token[], kind: string): string[] {
	return line.filter((token) => token.kind === kind).map((token) => token.text);
}

function text(lines: Token[][]): string {
	return lines.map((line) => line.map((token) => token.text).join("")).join("\n");
}

test("every character comes back, line for line", () => {
	const source = 'flowchart LR\n\n  a["Hi"] --> b\n';
	assert.equal(text(highlight(source)), source);
	assert.equal(highlight(source).length, source.split("\n").length);
});

test("the opening words and the direction are keywords", () => {
	const [line] = highlight("flowchart LR");
	assert.deepEqual(kinds(line, "keyword"), ["flowchart", "LR"]);
});

test("a comment runs to the end of its line only", () => {
	const lines = highlight("%% a note\nflowchart TD");
	assert.deepEqual(kinds(lines[0], "comment"), ["%% a note"]);
	assert.deepEqual(kinds(lines[1], "keyword"), ["flowchart", "TD"]);
});

test("an arrow is read as an arrow, spaced or not", () => {
	for (const [source, arrow] of [
		["a-->b", "-->"],
		["a --> b", "-->"],
		["a -.-> b", "-.->"],
		["a ==> b", "==>"],
		["a --x b", "--x"],
		["a ->> b", "->>"],
	]) {
		const [line] = highlight(source);
		assert.deepEqual(kinds(line, "arrow"), [arrow], source);
		assert.equal(text([line]), source);
	}
});

test("a hyphenated word stays one word", () => {
	const [line] = highlight("stateDiagram-v2");
	assert.deepEqual(kinds(line, "keyword"), ["stateDiagram-v2"]);
});

test("quotes and edge labels read as strings", () => {
	const [line] = highlight('a -->|yes| b["Done"]');
	assert.deepEqual(kinds(line, "string"), ["|yes|", '"Done"']);
});

test("a Markdown string carries its colour onto every line it spans", () => {
	const lines = highlight('a["`### Title\nA body`"] --> b');
	assert.deepEqual(kinds(lines[0], "string"), ['"`### Title']);
	assert.deepEqual(kinds(lines[1], "string"), ['A body`"']);
	assert.deepEqual(kinds(lines[1], "arrow"), ["-->"]);
});

test("an unterminated quote does not swallow the rest of the file", () => {
	const lines = highlight('a["Oops\nflowchart LR');
	assert.equal(lines.length, 2);
	assert.deepEqual(kinds(lines[1], "keyword"), ["flowchart", "LR"]);
});
