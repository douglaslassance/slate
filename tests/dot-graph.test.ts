/**
 * Offline tests for the DOT reader, against small graphs.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { appearance, cardText, orient } from "../src/mermaid-flowchart.ts";
import { parseDot } from "../src/dot-graph.ts";

test("a node shows its label as plain text with its line breaks, or else its id, and nothing Graphviz lacks", () => {
	const chart = parseDot(String.raw`digraph {
		cut [label="Cut out\npipeline/cut_out.py\l", kind=local, title="Ignored"]
		sheet [kind=file, path="img/sheet.png"]
	}`);
	assert.equal(cardText(chart.nodes.get("cut")!), "**Cut out**\npipeline/cut\\_out.py");
	assert.equal(cardText(chart.nodes.get("sheet")!), "**sheet**");
	assert.equal(appearance(chart, chart.nodes.get("cut")!).color, null);
	assert.deepEqual(chart.nodes.get("sheet")!.classes, []);
});

test("a node takes its border, fill and dashes from Graphviz's own attributes", () => {
	const chart = parseDot(`digraph { a [color="#ff0000", style=dashed]; b [fillcolor="#00ff00"] }`);
	assert.deepEqual(appearance(chart, chart.nodes.get("a")!), { color: "#ff0000", dashed: true });
	assert.deepEqual(appearance(chart, chart.nodes.get("b")!), { color: "#00ff00", dashed: false });
});

test("arrows take their label, line and heads, and their ends the ports they name", () => {
	const chart = parseDot(`digraph {
		a:out -> b:in
		a -> c [style=dotted, label="the sheets a shot links"]
		b -> c [style=bold, dir=both, tailport=x, headport="y:n"]
		c -> a:n [style=invis]
	}`);
	const line = (i: number) => {
		const { label, line, arrowStart, arrowEnd, fromPort, toPort } = chart.edges[i];
		return { label, line, arrowStart, arrowEnd, fromPort, toPort };
	};
	assert.deepEqual(line(0), { label: "", line: "solid", arrowStart: false, arrowEnd: true, fromPort: "out", toPort: "in" });
	assert.deepEqual(line(1), {
		label: "the sheets a shot links",
		line: "dotted",
		arrowStart: false,
		arrowEnd: true,
		fromPort: undefined,
		toPort: undefined,
	});
	assert.deepEqual(line(2), { label: "", line: "thick", arrowStart: true, arrowEnd: true, fromPort: "x", toPort: "y" });
	assert.deepEqual([line(3).line, line(3).toPort], ["invisible", undefined]);
	assert.equal(parseDot("graph { a -- b }").edges[0].arrowEnd, false);
});

test("a cluster inside a cluster keeps its parent and its label as title", () => {
	const chart = parseDot(`digraph {
		rankdir=LR
		subgraph cluster_outer {
			label="Outer"
			title="Ignored"
			subgraph cluster_inner { label="Inner"; leaf }
			stem
		}
		stem -> leaf
	}`);
	assert.equal(chart.direction, "LR");
	assert.deepEqual(chart.subgraphs.get("cluster_outer"), {
		id: "cluster_outer",
		title: "Outer",
		text: "### Outer",
		parent: null,
	});
	assert.equal(chart.subgraphs.get("cluster_inner")!.parent, "cluster_outer");
	assert.equal(chart.parents.get("leaf"), "cluster_inner");
	assert.equal(chart.parents.get("stem"), "cluster_outer");
});

test("the reader's direction wins over the file's, unless they leave it to the file", () => {
	const source = "digraph { rankdir=LR; a -> b }";
	assert.equal(orient(parseDot(source), "TB").direction, "TB");
	assert.equal(orient(parseDot(source), "file").direction, "LR");
});
