/** Writes the canvas beside a Mermaid file and keeps it in step as the file changes. */

import { type App, TFile } from "obsidian";
import { type DiagramDirection, orient, parseFlowchart } from "./mermaid-flowchart.ts";
import { isDotFile, parseDot } from "./dot-graph.ts";
import { type CanvasData, canonical, isGenerated, layoutFlowchart, mergeCanvas, serialize } from "./mermaid-canvas.ts";

export class CanvasTakenError extends Error {}

export function canvasPathFor(file: TFile): string {
	return file.path.slice(0, file.path.length - file.extension.length) + "canvas";
}

/**
 * Brings `diagram.canvas` in line with `diagram.mmd`, creating it when `create`
 * is set. Returns the canvas, or null when there is none to sync.
 */
export async function syncCanvas(app: App, file: TFile, create: boolean, direction: DiagramDirection): Promise<TFile | null> {
	const source = await app.vault.read(file);
	const chart = orient(isDotFile(file.extension) ? parseDot(source) : parseFlowchart(source), direction);
	const fresh = await layoutFlowchart(chart);
	const path = canvasPathFor(file);
	const existing = app.vault.getAbstractFileByPath(path);

	if (!(existing instanceof TFile)) {
		return create ? app.vault.create(path, serialize(fresh.canvas)) : null;
	}

	const current = await app.vault.read(existing);
	const previous = parseCanvas(current);
	if (!previous || !isGenerated(previous)) {
		if (!create) return null;
		throw new CanvasTakenError(`${path} already exists and was not made by Slate, so it was left alone.`);
	}
	const merged = mergeCanvas(previous, fresh, chart);
	if (canonical(merged) !== canonical(previous)) await app.vault.modify(existing, serialize(merged));
	return existing;
}

function parseCanvas(text: string): CanvasData | null {
	try {
		const data = JSON.parse(text);
		return Array.isArray(data?.nodes) && Array.isArray(data?.edges) ? data : null;
	} catch {
		return null;
	}
}
