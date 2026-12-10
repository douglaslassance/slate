/**
 * Offline tests for the DOT reader, against small graphs and against the pipeline it replaced a Mermaid file for.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { type Flowchart, appearance, cardText, orient, parseFlowchart } from "../src/mermaid-flowchart.ts";
import { parseDot } from "../src/dot-graph.ts";
import { fixture } from "./helpers.ts";

test("a file and a step build their cards from their attributes", () => {
	const chart = parseDot(`digraph {
		sheet [kind=file, title="Design sheet", path="img/{design}.png", text="The sheet"]
		cut [
			kind=local
			title="Cut out"
			tool="pipeline/cut_out.py"
			command="cp a b &&
				pipeline/cut_out.py {image} {out}"
		]
	}`);
	assert.equal(cardText(chart.nodes.get("sheet")!), "### 📄 Design sheet\n`img/{design}.png`\n\n---\nThe sheet");
	assert.equal(
		cardText(chart.nodes.get("cut")!),
		"### 💻 Cut out\n`pipeline/cut_out.py`\n\n---\n```bash\ncp a b &&\npipeline/cut_out.py {image} {out}\n```"
	);
	assert.equal(appearance(chart, chart.nodes.get("cut")!).color, "#22c55e");
	assert.equal(appearance(chart, chart.nodes.get("sheet")!).color, null);
});

test("a node with a label shows it as Markdown, and a bare one its id", () => {
	const chart = parseDot(`digraph { a [label="**A** node"]; a -> b }`);
	assert.equal(cardText(chart.nodes.get("a")!), "**A** node");
	assert.equal(cardText(chart.nodes.get("b")!), "**b**");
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

test("a node's type is its own, or else its path's extension", () => {
	const chart = parseDot(`digraph {
		a [path="img/{design}_alpha.PNG"]
		b [path="fonts"]
		c [type=sheet, path="img/c.png"]
	}`);
	assert.deepEqual(
		["a", "b", "c"].map((id) => chart.nodes.get(id)!.type),
		["png", undefined, "sheet"]
	);
});

test("a cluster inside a cluster keeps its parent, title and text", () => {
	const chart = parseDot(`digraph {
		rankdir=LR
		subgraph cluster_outer {
			title="Outer"
			text="Around the inner one"
			subgraph cluster_inner { label="Inner"; leaf }
			stem
		}
		stem -> leaf
	}`);
	assert.equal(chart.direction, "LR");
	assert.deepEqual(chart.subgraphs.get("cluster_outer"), {
		id: "cluster_outer",
		title: "Outer",
		text: "### Outer\nAround the inner one",
		parent: null,
	});
	assert.equal(chart.subgraphs.get("cluster_inner")!.parent, "cluster_outer");
	assert.equal(chart.parents.get("leaf"), "cluster_inner");
	assert.equal(chart.parents.get("stem"), "cluster_outer");
});

test("the pipeline in DOT draws the same cards, groups and arrows as the Mermaid it replaced", () => {
	const dot = parseDot(fixture("pipeline.gv"));
	const mermaid = parseFlowchart(fixture("pipeline-cards.mmd"));
	const group = (id: string | null | undefined) => id?.replace(/^cluster_/, "") ?? null;
	const cards = (chart: Flowchart) =>
		[...chart.nodes.values()].map((node) => ({
			id: node.id,
			text: cardText(node).trim(),
			color: appearance(chart, node).color,
			group: group(chart.parents.get(node.id)),
		}));
	assert.deepEqual(cards(dot), cards(mermaid));
	const groups = (chart: Flowchart) =>
		[...chart.subgraphs.values()].map(({ id, title, text, parent }) => ({ id: group(id), title, text, parent: group(parent) }));
	assert.deepEqual(groups(dot), groups(mermaid));
	// The Mermaid file labelled an arrow with the port the DOT names on its end.
	const arrows = (chart: Flowchart) =>
		chart.edges
			.map(({ from, to, label, line, arrowStart, arrowEnd, fromPort, toPort }) =>
				[from, to, label || toPort || fromPort || "", line, arrowStart, arrowEnd].join(" ")
			)
			.sort();
	assert.deepEqual(arrows(dot), arrows(mermaid));
});

test("the reader's direction wins over the file's, unless they leave it to the file", () => {
	const source = "digraph { rankdir=LR; a -> b }";
	assert.equal(orient(parseDot(source), "TB").direction, "TB");
	assert.equal(orient(parseDot(source), "file").direction, "LR");
});
