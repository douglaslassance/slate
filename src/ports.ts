/**
 * The sockets a diagram's lines plug into, for a diagram whose arrows name ports, as a node editor draws them.
 *
 * Every card gets a socket on each side lines meet it: one per port named there, and one of its own for the lines
 * that name none.
 */

import type { Flowchart } from "./mermaid-flowchart.ts";

export type Flow = "in" | "out";

export interface Socket {
	id: string;
	node: string;
	flow: Flow;
	/** Empty for the card's own socket, which the lines naming no port share. */
	name: string;
	/** A card's own socket beside named ones, which takes what the card finds by itself rather than what it is given. */
	implicit: boolean;
}

export interface Sockets {
	/** Each card's sockets, inputs then outputs, its own first and the rest in the order the file first wires them. */
	byNode: Map<string, Socket[]>;
	/** The sockets each line leaves and enters by, by its place in the chart, or null for an invisible one. */
	ends: ({ from: Socket; to: Socket } | null)[];
}

/** The chart's sockets, or null when no arrow names a port, so the diagram draws as plain cards. */
export function socketsOf(chart: Flowchart): Sockets | null {
	if (!chart.edges.some((edge) => edge.fromPort || edge.toPort)) return null;
	const found = new Map<string, Socket>();
	const socket = (node: string, flow: Flow, name: string): Socket => {
		const id = [node, flow, name].join("\u0000");
		let made = found.get(id);
		if (!made) {
			made = { id, node, flow, name, implicit: false };
			found.set(id, made);
		}
		return made;
	};
	const ends = chart.edges.map((edge) =>
		edge.line === "invisible"
			? null
			: { from: socket(edge.from, "out", edge.fromPort ?? ""), to: socket(edge.to, "in", edge.toPort ?? "") }
	);

	const byNode = new Map<string, Socket[]>();
	for (const made of found.values()) byNode.set(made.node, [...(byNode.get(made.node) ?? []), made]);
	for (const list of byNode.values()) {
		const named = list.some((s) => s.name);
		for (const s of list) s.implicit = !s.name && named;
		const rank = (s: Socket) => (s.flow === "in" ? 0 : 2) + (s.name ? 1 : 0);
		list.sort((a, b) => rank(a) - rank(b));
	}

	return { byNode, ends };
}
