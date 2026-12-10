/**
 * Offline tests for the Mermaid flowchart parser and its layout.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NotAFlowchartError, cardText, mermaidSafe, parseFlowchart } from "../src/mermaid-flowchart.ts";
import { crossings, layoutChart, roundedPath } from "../src/mermaid-layout.ts";

const pipeline = readFileSync(fileURLToPath(new URL("./fixtures/pipeline.mmd", import.meta.url)), "utf8");

test("the pipeline parses into its nodes, subgraphs and links", () => {
	const chart = parseFlowchart(pipeline);
	assert.equal(chart.direction, "TB");
	assert.equal(chart.nodes.size, 27);
	assert.deepEqual([...chart.subgraphs.keys()], ["story", "sheets", "booklet", "model", "anim"]);
	assert.equal(chart.edges.length, 34);
	assert.equal(chart.parents.get("readme"), "story");
	assert.equal(chart.parents.get("game"), undefined);
	assert.equal(chart.nodes.get("readme")!.label, "pitch README.md\ntitle, style name, primary color");
	assert.deepEqual(chart.nodes.get("skin")!.classes, ["planned"]);
	assert.equal(chart.edges.filter((e) => e.line === "dotted").length, 3);
});

test("a chain with & links every node on each side", () => {
	const chart = parseFlowchart("graph LR\n  a & b --> c --> d & e");
	assert.equal(chart.direction, "LR");
	assert.deepEqual(
		chart.edges.map((e) => `${e.from}${e.to}`),
		["ac", "bc", "cd", "ce"]
	);
});

test("links keep their text, line and arrows", () => {
	const chart = parseFlowchart(
		["flowchart TD", "a -- yes --> b", "b -->|no| c", "c -.-> d", "d ==> e", "e --- f", "f <--> g", "g ~~~ h"].join("\n")
	);
	const edges = chart.edges.map((e) => [e.from, e.to, e.label, e.line, e.arrowStart, e.arrowEnd]);
	assert.deepEqual(edges, [
		["a", "b", "yes", "solid", false, true],
		["b", "c", "no", "solid", false, true],
		["c", "d", "", "dotted", false, true],
		["d", "e", "", "thick", false, true],
		["e", "f", "", "solid", false, false],
		["f", "g", "", "solid", true, true],
		["g", "h", "", "invisible", false, false],
	]);
});

test("shapes, classes and nested subgraphs parse", () => {
	const chart = parseFlowchart(
		[
			"flowchart TD",
			"subgraph outer [Outer]",
			"  subgraph inner",
			"    a((Round)):::hot --> b{Choice}",
			"  end",
			"  c[(Database)]",
			"end",
			"classDef hot fill:#f96",
		].join("\n")
	);
	assert.equal(chart.nodes.get("a")!.label, "Round");
	assert.deepEqual(chart.nodes.get("a")!.classes, ["hot"]);
	assert.equal(chart.nodes.get("b")!.label, "Choice");
	assert.equal(chart.nodes.get("c")!.label, "Database");
	assert.equal(chart.subgraphs.get("inner")!.parent, "outer");
	assert.equal(chart.parents.get("a"), "inner");
	assert.equal(chart.parents.get("c"), "outer");
	assert.deepEqual(chart.classDefs.get("hot"), { fill: "#f96" });
});

test("a Markdown label is kept as Markdown, across lines and with code", () => {
	const source = [
		"flowchart TD",
		'  a["`### Prompt',
		"  Assembles the prompt from:",
		"  ```",
		"  prompt.py --pitch isekai",
		"  ```",
		'  `"] --> b',
	].join("\n");
	const node = parseFlowchart(source).nodes.get("a")!;
	assert.equal(node.markdown, true);
	assert.equal(cardText(node), "### Prompt\nAssembles the prompt from:\n```\nprompt.py --pitch isekai\n```");
});

test("a Markdown label keeps its blank lines, so a rule under a line stays a rule", () => {
	const source = ["flowchart TD", '  a["`### Save', "  `save.py`", "", "  ---", '  Keeps the call`"]'].join("\n");
	assert.equal(cardText(parseFlowchart(source).nodes.get("a")!), "### Save\n`save.py`\n\n---\nKeeps the call");
});

test("a plain label's first line becomes the card's title", () => {
	const node = parseFlowchart('flowchart TD\n  a["check_model.py<br/>- renders *three* views"]').nodes.get("a")!;
	assert.equal(cardText(node), "**check\\_model.py**\n\\- renders \\*three\\* views");
});

test("other diagram types are turned away", () => {
	assert.throws(() => parseFlowchart("sequenceDiagram\n  a->>b: hi"), NotAFlowchartError);
});

test("Markdown labels are cut down to what Mermaid can draw", () => {
	const fence = "```";
	const source = ['flowchart TD', '  a["`### Prompt', "Run `prompt.py` first", fence, "prompt.py --pitch", fence, '`"] --> b'].join("\n");
	assert.equal(mermaidSafe(source), ['flowchart TD', '  a["`**Prompt**', "Run prompt.py first", "prompt.py --pitch", '`"] --> b'].join("\n"));
	assert.equal(mermaidSafe('flowchart TD\n  a["plain <br/> label"]'), 'flowchart TD\n  a["plain <br/> label"]');
});

test("lines route between cards, nested groups included", async () => {
	const chart = parseFlowchart("flowchart TD\n subgraph g1 [One]\n  subgraph g2 [Two]\n   a --> b\n  end\n  c\n end\n b --> c\n c -->|maybe| d");
	const layout = await layoutChart(chart, () => ({ width: 100, height: 40 }), {
		groupHeader: 40,
		groupPadding: 20,
		labelSize: (text) => ({ width: text.length * 7, height: 20 }),
	});
	const touches = (p: { x: number; y: number }, b: { x: number; y: number; width: number; height: number }) =>
		p.x >= b.x - 1 && p.x <= b.x + b.width + 1 && p.y >= b.y - 1 && p.y <= b.y + b.height + 1;
	for (const routed of layout.edges) {
		assert.ok(touches(routed.points[0], layout.nodes.get(routed.edge.from)!), `${routed.edge.from} start`);
		assert.ok(touches(routed.points.at(-1)!, layout.nodes.get(routed.edge.to)!), `${routed.edge.to} end`);
		for (let i = 1; i < routed.points.length; i++) {
			const [p, q] = [routed.points[i - 1], routed.points[i]];
			assert.ok(Math.abs(p.x - q.x) < 0.01 || Math.abs(p.y - q.y) < 0.01, "segments are horizontal or vertical");
		}
	}
	assert.ok(layout.edges.find((r) => r.edge.label === "maybe")!.label);
	const inner = layout.groups.get("g2")!;
	const outer = layout.groups.get("g1")!;
	assert.ok(inner.x >= outer.x && inner.y >= outer.y + 40 - 1, "the inner group sits under the outer group's title");
});

test("a group's Markdown label keeps its description under its title", () => {
	const chart = parseFlowchart(['flowchart TB', '  subgraph sheet["`### Design sheet', "  A character or a prop`\"]", "    a", "  end", "  subgraph book [Booklet]", "    b", "  end"].join("\n"));
	assert.deepEqual(chart.subgraphs.get("sheet"), { id: "sheet", title: "Design sheet", text: "### Design sheet\nA character or a prop", parent: null });
	assert.equal(chart.subgraphs.get("book")!.text, "### Booklet");
	assert.equal(chart.parents.get("a"), "sheet");
});

test("a group's title sits inside its box, above its cards", async () => {
	const chart = parseFlowchart("flowchart TD\n subgraph g [Wide]\n  a --> b\n end");
	const layout = await layoutChart(chart, () => ({ width: 100, height: 40 }), {
		groupHeader: 20,
		groupPadding: 20,
		groupTitle: () => 50,
	});
	const group = layout.groups.get("g")!;
	for (const id of ["a", "b"]) assert.ok(layout.nodes.get(id)!.y >= group.y + 20 + 50 + 20 - 1, `${id} sits under the title`);
});

test("rounded paths cut each corner by the radius", () => {
	const d = roundedPath([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }], 10);
	assert.equal(d, "M0,0 L0,90 Q0,100 10,100 L100,100");
});

test("a line jumps the lines drawn before it, never those drawn after", () => {
	const across = [{ x: 0, y: 50 }, { x: 100, y: 50 }];
	const down = [{ x: 50, y: 0 }, { x: 50, y: 20 }, { x: 50, y: 100 }];
	assert.deepEqual(crossings([across, down]), [[], [{ segment: 1, at: 30 }]]);
	assert.deepEqual(crossings([down, across]), [[], [{ segment: 0, at: 50 }]]);
});

test("lines that only touch or run alongside each other never hop", () => {
	const across = [{ x: 0, y: 50 }, { x: 100, y: 50 }];
	const branch = [{ x: 50, y: 50 }, { x: 50, y: 100 }];
	const alongside = [{ x: 20, y: 50 }, { x: 150, y: 50 }];
	assert.deepEqual(crossings([across, branch, alongside]), [[], [], []]);
});

test("a hop bows up over the line it crosses, whichever way its line runs", () => {
	const hops = { at: [{ segment: 0, at: 50 }], radius: 5 };
	assert.equal(roundedPath([{ x: 0, y: 0 }, { x: 100, y: 0 }], 10, hops), "M0,0 L45,0 A5,5 0 0 1 55,0 L100,0");
	assert.equal(roundedPath([{ x: 100, y: 0 }, { x: 0, y: 0 }], 10, hops), "M100,0 L55,0 A5,5 0 0 0 45,0 L0,0");
});

test("hops closer than their radius merge, and none reaches a line's ends", () => {
	const straight = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
	const near = { at: [{ segment: 0, at: 40 }, { segment: 0, at: 48 }], radius: 5 };
	assert.equal(roundedPath(straight, 10, near), "M0,0 L35,0 A9,5 0 0 1 53,0 L100,0");
	assert.equal(roundedPath(straight, 10, { at: [{ segment: 0, at: 95 }], radius: 5 }), "M0,0 L100,0");
});

test("a corner tightens to make room for a hop beside it, and a hop at the corner itself is cut", () => {
	const corner = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
	const beside = roundedPath(corner, 10, { at: [{ segment: 0, at: 87 }, { segment: 1, at: 12 }], radius: 5 });
	assert.equal(beside, "M0,0 L82,0 A5,5 0 0 1 92,0 L93,0 Q100,0 100,7 L100,7 A5,5 0 0 0 100,17 L100,100");
	const at = roundedPath(corner, 10, { at: [{ segment: 0, at: 98 }], radius: 5 });
	assert.equal(at, "M0,0 L93,0 A3.5,5 0 0 1 100,0 L100,0 Q100,0 100,0 L100,100");
});
