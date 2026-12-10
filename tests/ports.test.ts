/**
 * Offline tests for the sockets a diagram's ports give its cards.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDot } from "../src/dot-graph.ts";
import { parseFlowchart } from "../src/mermaid-flowchart.ts";
import { type Socket, socketsOf } from "../src/ports.ts";
import { FLOW_SIDES, type Port, layoutChart } from "../src/mermaid-layout.ts";

const PIPELINE = `digraph {
	entry [kind=file, path="assets/{design}.md"]
	call [kind=file, path="generated/{design}_call.json"]
	sheet [kind=file, path="img/{design}.png"]
	record [kind=file, path="img/{design}.json"]
	folder [kind=file, path="fonts"]
	generate [kind=cloud, command="generate.py {call} {image} {record}"]
	entry -> generate
	call -> generate:call
	generate:image -> sheet
	generate:record -> record
	folder -> generate
}`;

test("a diagram without ports has no sockets", () => {
	assert.equal(socketsOf(parseDot("digraph { a -> b }")), null);
	assert.equal(socketsOf(parseFlowchart("flowchart TB\n a --> b")), null);
});

test("a card's own socket comes first, then its named ones as the file wires them", () => {
	const sockets = socketsOf(parseDot(PIPELINE))!;
	const generate = sockets.byNode.get("generate")!.map((s) => `${s.flow} ${s.name || "(own)"}`);
	assert.deepEqual(generate, ["in (own)", "in call", "out image", "out record"]);
	assert.deepEqual(
		sockets.byNode.get("sheet")!.map((s) => s.flow),
		["in"]
	);
	assert.deepEqual(
		sockets.byNode.get("entry")!.map((s) => s.flow),
		["out"]
	);
});

test("a socket takes the type of what plugs into it, and a card's own socket its card's", () => {
	const sockets = socketsOf(parseDot(PIPELINE))!;
	const types = Object.fromEntries(sockets.byNode.get("generate")!.map((s) => [s.name || "own", s.type ?? null]));
	assert.deepEqual(types, { own: null, call: "json", image: "png", record: "json" });
	assert.equal(sockets.byNode.get("entry")![0].type, "md");
	assert.equal(sockets.byNode.get("folder")![0].type, undefined);
});

test("an untyped card's own socket takes what plugs into it when that agrees", () => {
	const sockets = socketsOf(
		parseDot(`digraph {
			pages [path="booklet.typ"]
			pdf [path="booklet.pdf"]
			build -> pdf
			pages -> build
			other -> build:x
		}`)
	)!;
	assert.deepEqual(
		sockets.byNode.get("build")!.map((s) => [s.flow, s.name, s.type]),
		[
			["in", "", "typ"],
			["in", "x", undefined],
			["out", "", "pdf"],
		]
	);
});

test("a step's own socket is implicit, a file's is not", () => {
	const sockets = socketsOf(parseDot(PIPELINE))!;
	assert.equal(sockets.byNode.get("generate")![0].implicit, true);
	assert.equal(sockets.byNode.get("entry")![0].implicit, false);
});

test("a socket whose plugs disagree on their type has none", () => {
	const sockets = socketsOf(
		parseDot(`digraph {
			a [path="a.png"]
			b [path="b.md"]
			a -> step:in
			b -> step:in
		}`)
	)!;
	assert.equal(sockets.byNode.get("step")![0].type, undefined);
});

test("each type takes the next colour as it first appears", () => {
	const sockets = socketsOf(parseDot(PIPELINE))!;
	assert.deepEqual([...sockets.colors.keys()], ["md", "json", "png"]);
	assert.deepEqual([...sockets.colors.values()], ["var(--color-blue)", "var(--color-green)", "var(--color-orange)"]);
});

test("every line plugs into the sockets of its ends, and an invisible one into none", () => {
	const chart = parseDot(`digraph { a -> b:in; a -> b [style=invis] }`);
	const sockets = socketsOf(chart)!;
	assert.equal(sockets.ends[0]!.from.id, sockets.byNode.get("a")![0].id);
	assert.equal(sockets.ends[0]!.to.name, "in");
	assert.equal(sockets.ends[1], null);
});

test("the layout plugs each line into the sockets its ends name", async () => {
	const chart = parseDot(`digraph { rankdir=LR; a -> b:first; a -> b:second; b:out -> c }`);
	const sockets = socketsOf(chart)!;
	const ports = new Map<string, Port[]>();
	const ids = new Map<Socket, string>();
	const size = { width: 100, height: 60 };
	for (const [node, list] of sockets.byNode) {
		ports.set(
			node,
			list.map((socket, i) => {
				const side = FLOW_SIDES[chart.direction][socket.flow];
				const port = { id: `port${ids.size}`, side, x: side === "WEST" ? 0 : size.width, y: 10 + 20 * i };
				ids.set(socket, port.id);
				return port;
			})
		);
	}
	const layout = await layoutChart(chart, () => size, {
		groupHeader: 0,
		groupPadding: 0,
		ports,
		ends: sockets.ends.map((end) => end && { from: ids.get(end.from)!, to: ids.get(end.to)! }),
	});
	const b = layout.nodes.get("b")!;
	const [first, second, out] = layout.edges;
	assert.deepEqual(first.points.at(-1), { x: b.x, y: b.y + 10 });
	assert.deepEqual(second.points.at(-1), { x: b.x, y: b.y + 30 });
	assert.deepEqual(out.points[0], { x: b.x + size.width, y: b.y + 50 });
});
