/**
 * Offline tests for turning a Mermaid flowchart into a canvas and syncing it.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseFlowchart } from "../src/mermaid-flowchart.ts";
import { parseDot } from "../src/dot-graph.ts";
import { canonical, canvasId, layoutFlowchart, mergeCanvas, serialize, sides } from "../src/mermaid-canvas.ts";

const pipeline = readFileSync(fileURLToPath(new URL("./fixtures/pipeline.mmd", import.meta.url)), "utf8");

test("the pipeline lays out without overlapping cards", async () => {
	const { canvas } = await layoutFlowchart(parseFlowchart(pipeline));
	const cards = canvas.nodes.filter((n) => n.type === "text");
	assert.equal(cards.length, 27);
	assert.equal(canvas.nodes.filter((n) => n.type === "group").length, 5);
	for (const a of cards) {
		for (const b of cards) {
			if (a === b) continue;
			const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
			assert.ok(apart, `${a.id} overlaps ${b.id}`);
		}
	}
	const skin = canvas.nodes.find((n) => n.id === canvasId("skin"))!;
	assert.deepEqual(skin.styleAttributes, { border: "dashed" });
	assert.equal(canvas.edges.length, 34);
	assert.ok(canvas.edges.every((e) => e.styleAttributes?.pathfindingMethod === "direct"));
});

test("a sync keeps the user's moves and additions and takes the file's text", async () => {
	const before = parseFlowchart("flowchart TD\n  a[Alpha] --> b[Beta]");
	const first = (await layoutFlowchart(before)).canvas;
	const moved = {
		...first,
		nodes: [
			...first.nodes.map((n) => (n.id === canvasId("a") ? { ...n, x: n.x + 500, y: n.y - 100 } : n)),
			{ id: "note1", type: "text", x: 0, y: 0, width: 100, height: 50, text: "mine" },
		],
	};

	const after = parseFlowchart("flowchart TD\n  a[Alpha renamed] --> b[Beta]\n  a --> c[Gamma]");
	const merged = mergeCanvas(moved, await layoutFlowchart(after), after);

	const a = merged.nodes.find((n) => n.id === canvasId("a"))!;
	const movedA = moved.nodes.find((n) => n.id === canvasId("a"))!;
	assert.equal(a.x, movedA.x);
	assert.equal(a.y, movedA.y);
	assert.equal(a.text, "**Alpha renamed**");
	assert.ok(merged.nodes.some((n) => n.id === "note1"));
	assert.ok(merged.nodes.some((n) => n.id === canvasId("c")));
	assert.equal(merged.edges.length, 2);
});

test("lines leave by the sides that face each other", () => {
	const box = (x: number, y: number) => ({ id: "", type: "text", x, y, width: 100, height: 50 });
	assert.deepEqual(sides(box(0, 0), box(0, 200)), ["bottom", "top"]);
	assert.deepEqual(sides(box(0, 200), box(0, 0)), ["top", "bottom"]);
	assert.deepEqual(sides(box(0, 0), box(300, 10)), ["right", "left"]);
});

test("a canvas is written as Obsidian writes it", async () => {
	const { canvas } = await layoutFlowchart(parseFlowchart("flowchart TD\n  a --> b"));
	const text = serialize(canvas);
	assert.deepEqual(JSON.parse(text), canvas);
	assert.match(text, /^\{\n\t"nodes":\[\n\t\t\{"id":"mmd:a"/);
	assert.equal(canonical(JSON.parse(text)), canonical(canvas));
});

test("a canvas line names the port it plugs into, having no sockets to show it", async () => {
	const { canvas } = await layoutFlowchart(parseDot(`digraph { a -> b:in; b:out -> c; c -> d [label="free text"] }`));
	assert.deepEqual(
		canvas.edges.map((e) => e.label),
		["in", "out", "free text"]
	);
});
