import { type Editor, MarkdownView, Notice, Plugin, TFile, TFolder } from "obsidian";
import { DEFAULT_SETTINGS, SlateSettings, SlateSettingTab } from "./settings";
import { fountainEditorExtension, FOUNTAIN_EXTENSION } from "./fountain-editor";
import { formatFountain, minimalEdit } from "./fountain-format";
import { fountainReadingProcessor } from "./fountain-reading";
import { FountainSuggest } from "./fountain-suggest";
import { DIAGRAM_EXTENSIONS, MERMAID_EXTENSIONS, MERMAID_VIEW_TYPE, MermaidView } from "./mermaid-view.ts";
import { DOT_EXTENSIONS } from "./dot-graph.ts";
import { CanvasTakenError, syncCanvas } from "./mermaid-sync.ts";
import { exportWithNotice } from "./mermaid-export.ts";
import { NotAFlowchartError } from "./mermaid-flowchart.ts";
import { type Counts, explorerTrees, hideEmptyFolders, parseFileTypes, showAllFolders, untitledPath } from "./explorer.ts";

const log = (...args: unknown[]) => console.log("[Slate]", ...args);

export default class SlatePlugin extends Plugin {
	settings: SlateSettings;
	private originalCodeMirrorSave: (() => unknown) | null = null;
	private restoreSaveCommand: (() => void) | null = null;

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new SlateSettingTab(this.app, this));
		this.registerFountainSupport();
		this.registerMermaidSupport();
		this.registerExplorerFilter();
	}

	onunload() {
		for (const tree of explorerTrees(this.app)) showAllFolders(tree);
		this.restoreSaveCommand?.();
		const adapter = (window as any).CodeMirrorAdapter;
		if (adapter?.commands && this.originalCodeMirrorSave) {
			adapter.commands.save = this.originalCodeMirrorSave;
		}
	}

	/**
	 * Keep the file explorer's folder filter in step with the setting.
	 *
	 * The explorer builds a fresh tree every time its pane is closed and
	 * reopened, so the filter is re-checked on each layout change rather than
	 * installed once and trusted.
	 */
	private registerExplorerFilter(): void {
		this.app.workspace.onLayoutReady(() => this.syncExplorerFilter());
		this.registerEvent(this.app.workspace.on("layout-change", () => this.syncExplorerFilter()));
	}

	/**
	 * Turn the folder filter on or off in every open file explorer. Pass
	 * `rebuild` when what counts as content has changed under it.
	 */
	syncExplorerFilter(rebuild = false): void {
		try {
			const counts = this.countsAsContent();
			for (const tree of explorerTrees(this.app)) {
				if (rebuild) showAllFolders(tree);
				if (this.settings.hideEmptyFolders) hideEmptyFolders(tree, counts);
				else showAllFolders(tree);
			}
		} catch (err) {
			log("Could not filter the file explorer; its internals must have moved.", err);
		}
	}

	/**
	 * What makes a file worth keeping its folder for: Obsidian can open it, and
	 * its type is not on the ignore list.
	 *
	 * "Detect all file extensions" is read on every call, since it lives in
	 * Obsidian's settings rather than Slate's and can turn over at any time.
	 */
	private countsAsContent(): Counts {
		const app = this.app as any;
		const ignored = parseFileTypes(this.settings.ignoredFileTypes);
		return (extension) => {
			if (ignored.has(extension.toLowerCase())) return false;
			if (app.vault?.getConfig?.("showUnsupportedFiles") === true) return true;
			return app.viewRegistry?.isExtensionRegistered?.(extension) === true;
		};
	}

	/**
	 * Open .fountain files in Obsidian's own markdown editor and paint them as
	 * screenplays.
	 *
	 * Reusing the markdown editor rather than registering a bespoke view keeps
	 * undo, search, and every other editor plugin working, and keeps the file a
	 * first-class vault citizen so wikilinks and the graph still see it.
	 *
	 * Another plugin may already own the extension. Obsidian throws in that
	 * case, so the editor layer is still registered and only the file
	 * association is skipped, leaving the other plugin in charge of opening.
	 */
	private registerFountainSupport(): void {
		let ownsExtension = true;
		try {
			this.registerExtensions([FOUNTAIN_EXTENSION], "markdown");
		} catch (err) {
			ownsExtension = false;
			log(`Could not claim .${FOUNTAIN_EXTENSION} files, another plugin owns them.`, err);
		}

		// Losing the extension is silent: the other plugin opens and Slate looks broken.
		if (!ownsExtension) {
			const owner = this.extensionOwner(FOUNTAIN_EXTENSION);
			new Notice(
				`Slate: ${owner} already handles .${FOUNTAIN_EXTENSION} files, so Slate's screenplay formatting and character links are off. ` +
					`Turn it off in Settings > Community plugins, then fully quit and reopen Obsidian. Disabling alone does not release the file type.`,
				20000
			);
		}
		this.registerEditorExtension(fountainEditorExtension(this.app));
		this.registerMarkdownPostProcessor(fountainReadingProcessor(this.app));
		this.registerEditorSuggest(new FountainSuggest(this.app));
		this.hookSaveCommand();

		this.addCommand({
			id: "new-screenplay",
			name: "New screenplay",
			callback: () => {
				const active = this.app.workspace.getActiveFile();
				void this.newScreenplay(this.app.fileManager.getNewFileParent(active?.path ?? ""));
			},
		});
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, folder) => {
				if (!(folder instanceof TFolder)) return;
				menu.addItem((item) =>
					item
						.setSection("action-primary")
						.setIcon("clapperboard")
						.setTitle("New screenplay")
						.onClick(() => void this.newScreenplay(folder))
				);
			})
		);

		this.addCommand({
			id: "format-fountain",
			name: "Format Fountain",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (file?.extension !== FOUNTAIN_EXTENSION) return false;
				if (checking) return true;
				void this.formatFountainFile(file).then((changed) => {
					new Notice(changed ? "Slate: Screenplay formatted." : "Slate: Already formatted.");
				});
				return true;
			},
		});
	}

	/** Makes an empty script in `folder` and opens it with its name selected, as a new note does. */
	private async newScreenplay(folder: TFolder): Promise<void> {
		const path = untitledPath(folder.path, FOUNTAIN_EXTENSION, (taken) => !!this.app.vault.getAbstractFileByPath(taken));
		const file = await this.app.vault.create(path, "");
		await this.app.workspace.getLeaf(false).openFile(file, { state: { mode: "source" }, eState: { rename: "all" } });
	}

	/** Open .mmd, .mermaid, .gv and .dot files as their diagram, on a canvas that pans and zooms. */
	private registerMermaidSupport(): void {
		this.registerView(
			MERMAID_VIEW_TYPE,
			(leaf) =>
				new MermaidView(
					leaf,
					(file) => void this.convertToCanvas(file),
					() => this.settings.mermaidPngScale,
					() => this.settings.diagramDirection
				)
		);
		try {
			this.registerExtensions(MERMAID_EXTENSIONS, MERMAID_VIEW_TYPE);
		} catch (err) {
			log("Could not claim Mermaid files, another plugin owns them.", err);
			new Notice(
				`Slate: ${this.extensionOwner(MERMAID_EXTENSIONS[0])} already handles .mmd and .mermaid files, so Slate's Mermaid canvas is off. ` +
					`Turn it off in Settings > Community plugins, then fully quit and reopen Obsidian. Disabling alone does not release the file type.`,
				20000
			);
		}
		try {
			this.registerExtensions(DOT_EXTENSIONS, MERMAID_VIEW_TYPE);
		} catch (err) {
			log("Could not claim DOT files, another plugin owns them.", err);
			new Notice(
				`Slate: ${this.extensionOwner(DOT_EXTENSIONS[0])} already handles .gv and .dot files, so Slate draws no DOT graphs. ` +
					`Turn it off in Settings > Community plugins, then fully quit and reopen Obsidian. Disabling alone does not release the file type.`,
				20000
			);
		}

		const viewCommand = (id: string, name: string, run: (view: MermaidView) => void) =>
			this.addCommand({
				id,
				name,
				checkCallback: (checking) => {
					const view = this.app.workspace.getActiveViewOfType(MermaidView);
					if (!view) return false;
					if (!checking) run(view);
					return true;
				},
			});
		viewCommand("mermaid-zoom-in", "Zoom in", (view) => view.zoomIn());
		viewCommand("mermaid-zoom-out", "Zoom out", (view) => view.zoomOut());
		viewCommand("mermaid-actual-size", "Zoom to actual size", (view) => view.actualSize());
		viewCommand("mermaid-zoom-to-fit", "Zoom to fit", (view) => view.fit());
		viewCommand("mermaid-toggle-source", "Toggle diagram source", (view) => view.toggleSource());
		for (const format of ["png", "svg", "pdf"] as const) {
			this.addCommand({
				id: `mermaid-export-${format}`,
				name: `Export diagram as ${format.toUpperCase()}`,
				checkCallback: (checking) => {
					const file = this.app.workspace.getActiveFile();
					if (!file || !DIAGRAM_EXTENSIONS.includes(file.extension)) return false;
					if (!checking) {
						void exportWithNotice(this.app, file, format, this.settings.mermaidPngScale, this.settings.diagramDirection);
					}
					return true;
				},
			});
		}
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFile) || !DIAGRAM_EXTENSIONS.includes(file.extension)) return;
				for (const format of ["png", "svg", "pdf"] as const) {
					menu.addItem((item) =>
						item
							.setSection("action")
							.setIcon("image-down")
							.setTitle(`Export as ${format.toUpperCase()}`)
							.onClick(
								() =>
									void exportWithNotice(this.app, file, format, this.settings.mermaidPngScale, this.settings.diagramDirection)
							)
					);
				}
			})
		);

		this.addCommand({
			id: "mermaid-convert-to-canvas",
			name: "Convert diagram to canvas",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || !DIAGRAM_EXTENSIONS.includes(file.extension)) return false;
				if (!checking) void this.convertToCanvas(file);
				return true;
			},
		});

		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (!this.settings.syncMermaidCanvas) return;
				if (file instanceof TFile && DIAGRAM_EXTENSIONS.includes(file.extension)) this.scheduleCanvasSync(file);
			})
		);
	}

	private canvasSyncTimers = new Map<string, number>();

	/** Waits for a burst of saves to settle, then brings the diagram's canvas in line. */
	private scheduleCanvasSync(file: TFile): void {
		window.clearTimeout(this.canvasSyncTimers.get(file.path));
		const timer = window.setTimeout(() => {
			this.canvasSyncTimers.delete(file.path);
			syncCanvas(this.app, file, false, this.settings.diagramDirection).catch((err) => log(`Could not sync the canvas of ${file.path}.`, err));
		}, 300);
		this.canvasSyncTimers.set(file.path, timer);
	}

	private async convertToCanvas(file: TFile): Promise<void> {
		try {
			const canvas = await syncCanvas(this.app, file, true, this.settings.diagramDirection);
			if (canvas) await this.app.workspace.getLeaf("tab").openFile(canvas);
		} catch (err) {
			if (err instanceof NotAFlowchartError || err instanceof CanvasTakenError) {
				new Notice(`Slate: ${err.message}`, 8000);
			} else {
				new Notice(`Slate: ${file.name} could not become a canvas. Fix its syntax and try again.`, 8000);
				log("Could not build a canvas.", err);
			}
		}
	}

	/**
	 * Name the plugin that owns a file extension.
	 *
	 * Obsidian maps the extension to a view type, and every plugin declares the
	 * view types it registers, so the owner can be identified by working back
	 * from the registry. Falls back to a generic phrase if the internals move.
	 */
	private extensionOwner(extension: string): string {
		try {
			const app = this.app as any;
			const viewType = app.viewRegistry?.typeByExtension?.[extension];
			if (!viewType) return "another plugin";

			for (const plugin of Object.values(app.plugins?.plugins ?? {}) as any[]) {
				if (plugin === this) continue;
				const views = plugin?._children ?? [];
				const owns = views.some((c: any) => c?.type === viewType);
				if (owns) return `the "${plugin.manifest?.name ?? plugin.manifest?.id}" plugin`;
			}

			return `another plugin (view type "${viewType}")`;
		} catch {
			return "another plugin";
		}
	}

	private async formatFountainFile(file: TFile): Promise<boolean> {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (view?.file?.path === file.path) return formatInEditor(view.editor);

		const source = await this.app.vault.read(file);
		const formatted = formatFountain(source);
		if (formatted === source) return false;
		await this.app.vault.modify(file, formatted);
		return true;
	}

	/**
	 * Format on save, when the setting is on.
	 *
	 * Obsidian has no before-save event, so the save command is wrapped. The
	 * original is kept and restored on unload, so disabling Slate leaves the
	 * command exactly as it found it.
	 */
	private hookSaveCommand(): void {
		const commands = (this.app as any).commands;

		const adapter = (window as any).CodeMirrorAdapter;
		if (adapter?.commands) {
			this.originalCodeMirrorSave = adapter.commands.save ?? null;
			adapter.commands.save = () => commands?.executeCommandById?.("editor:save-file");
		} else {
			log("CodeMirrorAdapter.commands is missing, so Cmd/Ctrl+S may not reach the hook.");
		}

		const saveCommand = commands?.commands?.["editor:save-file"];
		if (!saveCommand) {
			log("editor:save-file not found, so format on save is inactive.");
			return;
		}

		// Undocumented and changed before, so log the shape rather than assume it.
		log("editor:save-file shape:", {
			callback: typeof saveCommand.callback,
			checkCallback: typeof saveCommand.checkCallback,
			editorCallback: typeof saveCommand.editorCallback,
		});

		if (typeof saveCommand.callback === "function") {
			const original = saveCommand.callback.bind(saveCommand);
			this.restoreSaveCommand = () => {
				saveCommand.callback = original;
			};
			saveCommand.callback = async () => {
				this.formatActiveFountainEditor();
				await original();
			};
			return;
		}

		if (typeof saveCommand.checkCallback === "function") {
			const original = saveCommand.checkCallback.bind(saveCommand);
			this.restoreSaveCommand = () => {
				saveCommand.checkCallback = original;
			};
			saveCommand.checkCallback = (checking: boolean) => {
				if (checking) return original(true);
				this.formatActiveFountainEditor();
				return original(false);
			};
			return;
		}

		log("editor:save-file has no callback we can wrap, so format on save is inactive.");
	}

	/**
	 * Format the .fountain file in the active editor, for the save hook.
	 *
	 * Synchronous on purpose. It runs from inside the save command, so the
	 * formatting has to be finished before the save writes, and awaiting
	 * anything here would let the write win the race.
	 */
	private formatActiveFountainEditor(): boolean {
		if (!this.settings.formatFountainOnSave) return false;
		try {
			const file = this.app.workspace.getActiveFile();
			if (file?.extension !== FOUNTAIN_EXTENSION) return false;

			const view = this.app.workspace.getActiveViewOfType(MarkdownView);
			if (view?.file?.path !== file.path) return false;

			return formatInEditor(view.editor);
		} catch (err) {
			// A formatter failure must never block the save itself.
			log("Format on save failed.", err);
			return false;
		}
	}

	/** Draws every open diagram again, after a setting they are drawn by changes. */
	redrawDiagrams(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(MERMAID_VIEW_TYPE)) {
			if (leaf.view instanceof MermaidView) leaf.view.redraw();
		}
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

function formatInEditor(editor: Editor): boolean {
	const source = editor.getValue();
	const edit = minimalEdit(source, formatFountain(source));
	if (!edit) return false;

	editor.replaceRange(edit.text, editor.offsetToPos(edit.from), editor.offsetToPos(edit.to));
	return true;
}