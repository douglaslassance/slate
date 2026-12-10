/**
 * Saves a Mermaid diagram as PNG, SVG or PDF, the way Slate's view draws it.
 *
 * The diagram is drawn again at 100% in a container out of sight, turned into
 * a plain SVG (text as text, no embedded HTML) by dom-to-svg, and the PNG and
 * PDF are made from that SVG, so all three show the same thing. The PDF goes
 * through Chromium's own printing in a hidden window, which embeds the fonts.
 *
 * The file goes wherever the save dialog points, inside the vault or out.
 */

import { type App, Notice, type TFile, loadMermaid } from "obsidian";
import { elementToSVG, inlineResources } from "dom-to-svg";
import { type DiagramDirection, mermaidSafe, orient } from "./mermaid-flowchart.ts";
import { renderCards } from "./mermaid-cards.ts";
import { isDotFile, parseDot } from "./dot-graph.ts";
import { errorMessage, flowchartOf, measuredSize, naturalSize } from "./mermaid-view.ts";

export type ExportFormat = "png" | "svg" | "pdf";

// Content pixels of background around an exported diagram.
const MARGIN = 32;

/** Asks where to save `file`, exports it there, and says how it went in a notice. */
export async function exportWithNotice(
	app: App,
	file: TFile,
	format: ExportFormat,
	scale: number,
	direction: DiagramDirection
): Promise<void> {
	const destination = await askWhereToSave(app, file, format);
	if (!destination) return;
	const notice = new Notice(`Slate: Exporting ${file.basename} as ${format.toUpperCase()}…`, 0);
	try {
		await exportDiagram(app, file, format, destination, scale, direction);
		notice.hide();
		new Notice(`Slate: Saved ${destination}.`);
	} catch (err) {
		notice.hide();
		new Notice(`Slate: ${file.name} could not be exported. ${errorMessage(err)}`, 8000);
		console.error("[Slate]", err);
	}
}

/** The path the save dialog came back with, or null when it was cancelled. */
async function askWhereToSave(app: App, file: TFile, format: ExportFormat): Promise<string | null> {
	const electron = window.require("electron");
	const result = await electron.remote.dialog.showSaveDialog({
		title: `Export as ${format.toUpperCase()}`,
		defaultPath: diskPath(app, file.path.slice(0, file.path.length - file.extension.length) + format),
		filters: [{ name: format.toUpperCase(), extensions: [format] }],
	});
	return result.canceled || !result.filePath ? null : result.filePath;
}

/** Where a vault path sits on disk, for a dialog that knows nothing of the vault. */
function diskPath(app: App, vaultPath: string): string {
	const path = window.require("path") as typeof import("path");
	const base = (app.vault.adapter as { basePath?: string }).basePath;
	return base ? path.join(base, vaultPath) : vaultPath;
}

/** Saves the diagram to `destination`, an absolute path on disk. */
export async function exportDiagram(
	app: App,
	file: TFile,
	format: ExportFormat,
	destination: string,
	scale: number,
	direction: DiagramDirection
): Promise<void> {
	const source = await app.vault.read(file);
	const host = document.body.createDiv({ cls: "slate-mermaid-export" });
	let dispose = () => {};
	try {
		({ dispose } = await draw(app, source, file.path, host, direction));
		const svg = await toSvg(host);
		if (format === "svg") await write(destination, svg);
		else if (format === "png") await write(destination, await toPng(svg, host, scale));
		else await write(destination, await toPdf(svg, host));
	} finally {
		dispose();
		host.remove();
	}
}

/** Draws the diagram at 100% inside `host`, as the view does: cards for a flowchart, Mermaid for the rest. */
async function draw(
	app: App,
	source: string,
	sourcePath: string,
	host: HTMLElement,
	direction: DiagramDirection
): Promise<{ dispose: () => void }> {
	const dot = isDotFile(sourcePath.slice(sourcePath.lastIndexOf(".") + 1));
	const mermaid = dot ? null : await loadMermaid();
	const drawable = mermaidSafe(source);
	await mermaid?.parse(drawable);
	const chart = orient(dot ? parseDot(source) : flowchartOf(source), direction);
	if (chart) {
		const scene = await renderCards(app, chart, sourcePath, host);
		scene.el.querySelectorAll(".slate-mermaid-edge-hit").forEach((hit) => hit.remove());
		scene.el.style.left = `${MARGIN}px`;
		scene.el.style.top = `${MARGIN}px`;
		host.style.width = `${scene.size.width + 2 * MARGIN}px`;
		host.style.height = `${scene.size.height + 2 * MARGIN}px`;
		return { dispose: () => scene.component.unload() };
	}

	const { svg: markup } = await mermaid!.render(`slate-mermaid-export-${Date.now()}`, drawable);
	const template = document.createElement("template");
	template.innerHTML = markup;
	const svg = template.content.querySelector("svg");
	if (!svg) throw new Error("Mermaid drew nothing.");
	host.appendChild(svg);
	const size = naturalSize(svg) ?? measuredSize(svg);
	svg.setAttribute("width", String(size.width));
	svg.setAttribute("height", String(size.height));
	svg.style.maxWidth = "none";
	svg.style.display = "block";
	svg.style.margin = `${MARGIN}px`;
	return { dispose: () => {} };
}

async function toSvg(host: HTMLElement): Promise<string> {
	splitWrappedText(host);
	const document = elementToSVG(host, { keepLinks: false });
	await inlineResources(document.documentElement);
	moveToOrigin(document.documentElement as unknown as SVGSVGElement);
	return new XMLSerializer().serializeToString(document);
}

/**
 * Splits every text node where its text wraps onto a new line. dom-to-svg
 * draws a text node of wrapping code (`white-space: pre-wrap`) as one line
 * squeezed to the first line's width, but places single-line nodes right.
 */
function splitWrappedText(root: HTMLElement): void {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	while (walker.nextNode()) nodes.push(walker.currentNode as Text);
	const range = document.createRange();
	for (let node of nodes) {
		let top: number | null = null;
		for (let i = 0; i < node.length; i++) {
			range.setStart(node, i);
			range.setEnd(node, i + 1);
			const rect = range.getClientRects()[0];
			if (!rect || rect.width === 0) continue;
			if (top !== null && rect.top > top + rect.height / 2) {
				node = node.splitText(i);
				i = 0;
			}
			top = rect.top;
		}
	}
}

/** The host is drawn far off screen, so its SVG starts there; this brings it back to 0, 0. */
function moveToOrigin(svg: SVGSVGElement): void {
	const [x, y, width, height] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
	if (!width || !height || (!x && !y)) return;
	const group = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "g");
	group.setAttribute("transform", `translate(${-x} ${-y})`);
	for (const child of Array.from(svg.childNodes)) {
		if (child.nodeName !== "style" && child.nodeName !== "defs") group.appendChild(child);
	}
	svg.appendChild(group);
	svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
}

/** `scale` is device pixels per CSS pixel, so the PNG stays sharp on a dense screen. */
async function toPng(svg: string, host: HTMLElement, scale: number): Promise<ArrayBuffer> {
	const { width, height } = host.getBoundingClientRect();
	const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		const canvas = document.createElement("canvas");
		canvas.width = Math.ceil(width * scale);
		canvas.height = Math.ceil(height * scale);
		const context = canvas.getContext("2d")!;
		context.scale(scale, scale);
		context.drawImage(image, 0, 0, width, height);
		const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
		if (!blob) throw new Error("The PNG could not be encoded.");
		return blob.arrayBuffer();
	} finally {
		URL.revokeObjectURL(url);
	}
}

/** Prints the SVG on a page of its own size in a hidden window. */
async function toPdf(svg: string, host: HTMLElement): Promise<ArrayBuffer> {
	const { width, height } = host.getBoundingClientRect();
	const electron = window.require("electron");
	const fs = window.require("fs") as typeof import("fs");
	const os = window.require("os") as typeof import("os");
	const path = window.require("path") as typeof import("path");

	const page = path.join(os.tmpdir(), `slate-mermaid-${Date.now()}.html`);
	const html =
		`<!doctype html><html><head><meta charset="utf-8"><style>` +
		`@page { size: ${Math.ceil(width)}px ${Math.ceil(height)}px; margin: 0; }` +
		`html, body { margin: 0; padding: 0; } svg { display: block; }` +
		`</style></head><body>${svg.replace(/^<\?xml[^>]*>/, "")}</body></html>`;
	await fs.promises.writeFile(page, html, "utf8");

	const win = new electron.remote.BrowserWindow({ show: false, width: Math.ceil(width), height: Math.ceil(height) });
	try {
		await win.loadFile(page);
		const pdf: Uint8Array = await win.webContents.printToPDF({
			printBackground: true,
			preferCSSPageSize: true,
			margins: { marginType: "none" },
		});
		return pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
	} finally {
		win.destroy();
		await fs.promises.rm(page, { force: true });
	}
}

async function write(path: string, data: string | ArrayBuffer): Promise<void> {
	const fs = window.require("fs") as typeof import("fs");
	await fs.promises.writeFile(path, typeof data === "string" ? data : Buffer.from(new Uint8Array(data)));
}
