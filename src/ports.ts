/**
 * The sockets a diagram's lines plug into, for a diagram whose arrows name ports, as a node editor draws them.
 *
 * Every card gets a socket on each side lines meet it: one per port named there, and one of its own for the lines
 * that name none. A socket takes its card's type, or else the type of what plugs into it, which gives it its colour.
 */

import type { Flowchart } from "./mermaid-flowchart.ts";

export type Flow = "in" | "out";

export interface Socket {
	id: string;
	node: string;
	flow: Flow;
	/** Empty for the card's own socket, which the lines naming no port share. */
	name: string;
	type?: string;
	/** A card's own socket beside named ones, which takes what the card finds by itself rather than what it is given. */
	implicit: boolean;
}

export interface Sockets {
	/** Each card's sockets, inputs then outputs, its own first and the rest in the order the file first wires them. */
	byNode: Map<string, Socket[]>;
	/** The sockets each line leaves and enters by, by its place in the chart, or null for an invisible one. */
	ends: ({ from: Socket; to: Socket } | null)[];
	/** Each type's colour, a CSS colour taken in turn from the theme's palette as the types first appear. */
	colors: Map<string, string>;
}

const PALETTE = ["blue", "green", "orange", "purple", "cyan", "pink", "yellow", "red"].map((name) => `var(--color-${name})`);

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

	// What plugs into each socket, from the cards at the other end of its lines.
	const plugged = new Map<Socket, Set<string | undefined>>();
	for (const end of ends) {
		if (!end) continue;
		for (const [own, other] of [
			[end.from, end.to],
			[end.to, end.from],
		]) {
			const types = plugged.get(own) ?? new Set();
			types.add(chart.nodes.get(other.node)?.type);
			plugged.set(own, types);
		}
	}

	const byNode = new Map<string, Socket[]>();
	for (const made of found.values()) byNode.set(made.node, [...(byNode.get(made.node) ?? []), made]);
	for (const [node, list] of byNode) {
		const named = list.some((s) => s.name);
		for (const s of list) {
			const types = [...plugged.get(s)!];
			const agreed = types.length === 1 ? types[0] : undefined;
			const type = (s.name ? undefined : chart.nodes.get(node)?.type) ?? agreed;
			if (type) s.type = type;
			s.implicit = !s.name && named;
		}
		const rank = (s: Socket) => (s.flow === "in" ? 0 : 2) + (s.name ? 1 : 0);
		list.sort((a, b) => rank(a) - rank(b));
	}

	const colors = new Map<string, string>();
	for (const node of chart.nodes.keys()) {
		for (const s of byNode.get(node) ?? []) {
			if (s.type && !colors.has(s.type)) colors.set(s.type, PALETTE[colors.size % PALETTE.length]);
		}
	}
	return { byNode, ends, colors };
}
