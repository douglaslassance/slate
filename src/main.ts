import { copyFile, rm, mkdtemp } from "fs/promises";
import { tileImages, calculateColumns } from "./tile";
import { tmpdir } from "os";
import { join } from "path";
import { App, type Editor, MarkdownView, Notice, Plugin, TFile, normalizePath } from "obsidian";
import { DEFAULT_SETTINGS, SlateSettings, SlateSettingTab, resolveOllamaHost } from "./settings";
import { generateShotBreakdown, summarizeLinks, convertToFountain, splitScriptIntoChunks, MODEL, Shot } from "./ollama";
import { generateStoryboardImages } from "./mflux";
import { collectLinkContents } from "./vault";
import { parseFountain, toPlainScript } from "./fountain";
import { extractRoster, linkNames, namesIn } from "./fountain-entities";
import { fountainEditorExtension, FOUNTAIN_EXTENSION } from "./fountain-editor";
import { formatFountain, minimalEdit } from "./fountain-format";
import { fountainReadingProcessor } from "./fountain-reading";
import { FountainSuggest } from "./fountain-suggest";
import { MERMAID_EXTENSIONS, MERMAID_VIEW_TYPE, MermaidView } from "./mermaid-view.ts";
import { CanvasTakenError, syncCanvas } from "./mermaid-sync.ts";
import { exportWithNotice } from "./mermaid-export.ts";
import { NotAFlowchartError } from "./mermaid-flowchart.ts";
import { type Counts, explorerTrees, hideEmptyFolders, parseFileTypes, showAllFolders } from "./explorer.ts";

const log = (...args: unknown[]) => console.log("[Slate]", ...args);

export default class SlatePlugin extends Plugin {
	settings: SlateSettings;
	private originalCodeMirrorSave: (() => unknown) | null = null;
	private restoreSaveCommand: (() => void) | null = null;

	/** Ollama host to talk to, defaulting when the setting is blank. */
	private get ollamaHost(): string {
		return resolveOllamaHost(this.settings.ollamaHost);
	}

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new SlateSettingTab(this.app, this));
		this.registerFountainSupport();
		this.registerMermaidSupport();
		this.registerExplorerFilter();

		this.addCommand({
			id: "generate-shot-breakdown",
			name: "Generate shot breakdown",
			callback: async () => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile) {
					new Notice("Slate: No active file.");
					return;
				}
				// A script is always Fountain; "Convert to Fountain" is the only way in.
				if (activeFile.extension !== FOUNTAIN_EXTENSION) {
					new Notice(
						`Slate: this needs a .${FOUNTAIN_EXTENSION} script. Run "Convert to Fountain" on this note first.`,
						8000
					);
					return;
				}

				const notice = new Notice("Slate: Generating shot breakdown…", 0);
				try {
					const { shots, breakdownFile } = await this.runShotBreakdown(activeFile, notice);
					notice.hide();
					await this.app.workspace.getLeaf(false).openFile(breakdownFile);
					new Notice(`Slate: Shot breakdown complete: ${shots.length} shots.`);
				} catch (err) {
					notice.hide();
					reportError(err);
				}
			},
		});

		// Command: Convert to Fountain.
		this.addCommand({
			id: "convert-to-fountain",
			name: "Convert to Fountain",
			callback: async () => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile) {
					new Notice("Slate: No active file.");
					return;
				}

				const scriptText = (await this.app.vault.read(activeFile)).trim();
				if (!scriptText) {
					new Notice("Slate: The current note is empty.");
					return;
				}

				const notice = new Notice("Slate: Converting to Fountain…", 0);

				let fountain: string;
				try {
					fountain = await convertToFountain(
						this.ollamaHost,
						MODEL,
						scriptText,
						(msg) => notice.setMessage(`Slate: ${msg}`)
					);
				} catch (err) {
					notice.hide();
					new Notice(`Slate error: ${err instanceof Error ? err.message : String(err)}`, 8000);
					console.error("[Slate]", err);
					return;
				}

				notice.hide();

				const folder = activeFile.parent?.path ?? "";
				const fountainPath = normalizePath(`${folder}/${activeFile.basename}.fountain`);

				const existing = this.app.vault.getAbstractFileByPath(fountainPath);
				if (existing instanceof TFile) {
					await this.app.vault.modify(existing, fountain);
				} else {
					await this.app.vault.create(fountainPath, fountain);
				}

				new Notice(`Slate: Fountain file ready: ${fountainPath}`);
			},
		});

		this.addCommand({
			id: "generate-storyboard-prompts",
			name: "Generate storyboard prompts",
			callback: async () => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile) {
					new Notice("Slate: No active file.");
					return;
				}

				const content = await this.app.vault.read(activeFile);
				const shots = parseShotsFromTable(content);

				if (shots.length === 0) {
					new Notice(
						'Slate: No shot breakdown table found. Run "Generate shot breakdown" first.',
						6000
					);
					return;
				}

				const notice = new Notice("Slate: Collecting links…", 0);
				const roster = await this.rosterForBreakdown(activeFile);
				const linkContents = await collectLinkContents(shots, roster, this.app);
				notice.setMessage("Slate: Summarizing links…");
				const linkSummaries = await summarizeLinks(
					this.ollamaHost,
					MODEL,
					linkContents
				);
				notice.hide();

				const sceneVaultPath = activeFile.parent?.path ?? "";
				const storyboardFolderVaultPath = normalizePath(`${sceneVaultPath}/Storyboard`);
				const rendersVaultPath = normalizePath(`${storyboardFolderVaultPath}/Renders`);
				const promptsVaultPath = normalizePath(`${storyboardFolderVaultPath}/Prompts`);
				await ensureVaultFolder(storyboardFolderVaultPath, this.app);
				await ensureVaultFolder(rendersVaultPath, this.app);
				await ensureVaultFolder(promptsVaultPath, this.app);

				let firstFile: TFile | null = null;

				for (let i = 0; i < shots.length; i++) {
					const shot = shots[i];
					const shotName = (this.settings.storyboardImageName || "Shot #").replace("#", String(shot.number));
					const promptVaultPath = normalizePath(`${promptsVaultPath}/${shotName}.md`);

					const promptContent = buildShotPrompt(shot, linkSummaries, this.settings, shotName, rendersVaultPath, sceneVaultPath);
					const existing = this.app.vault.getAbstractFileByPath(promptVaultPath);
					let promptFile: TFile;
					if (existing instanceof TFile) {
						await this.app.vault.modify(existing, promptContent);
						promptFile = existing;
					} else {
						promptFile = await this.app.vault.create(promptVaultPath, promptContent);
					}
					if (!firstFile) firstFile = promptFile;
				}

				if (firstFile) {
					await this.app.workspace.getLeaf(false).openFile(firstFile);
				}
				new Notice(`Slate: Prompts ready: ${shots.length} shots.`);
			},
		});

		this.addCommand({
			id: "generate-storyboard-images",
			name: "Generate storyboard",
			callback: async () => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile) {
					new Notice("Slate: No active file.");
					return;
				}

				const shots = parseShotsFromTable(await this.app.vault.read(activeFile));
				if (shots.length === 0) {
					new Notice(
						'Slate: No shot breakdown table found. Run "Generate shot breakdown" first.',
						6000
					);
					return;
				}

				const notice = new Notice("Slate: Generating storyboard…", 0);
				try {
					await this.runStoryboard(
						shots,
						await this.rosterForBreakdown(activeFile),
						activeFile.parent?.path ?? "",
						activeFile.parent?.name ?? activeFile.basename,
						notice
					);
					notice.hide();
					new Notice(`Slate: Storyboard ready: ${shots.length} shots.`);
				} catch (err) {
					notice.hide();
					reportError(err);
				}
			},
		});

		this.addCommand({
			id: "generate-storyboard-from-script",
			name: "Generate storyboard from script",
			callback: async () => {
				const activeFile = this.app.workspace.getActiveFile();
				if (!activeFile) {
					new Notice("Slate: No active file.");
					return;
				}
				// A script is always Fountain; "Convert to Fountain" is the only way in.
				if (activeFile.extension !== FOUNTAIN_EXTENSION) {
					new Notice(
						`Slate: this needs a .${FOUNTAIN_EXTENSION} script. Run "Convert to Fountain" on this note first.`,
						8000
					);
					return;
				}

				const notice = new Notice("Slate: Generating shot breakdown…", 0);
				try {
					const { shots, roster, breakdownFile, sceneVaultPath } =
						await this.runShotBreakdown(activeFile, notice);
					await this.app.workspace.getLeaf(false).openFile(breakdownFile);

					notice.setMessage("Slate: Generating storyboard…");
					await this.runStoryboard(shots, roster, sceneVaultPath, activeFile.basename, notice);

					notice.hide();
					new Notice(`Slate: Storyboard ready: ${shots.length} shots.`);
				} catch (err) {
					notice.hide();
					reportError(err);
				}
			},
		});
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

	/** Open .mmd and .mermaid files as their diagram, on a canvas that pans and zooms. */
	private registerMermaidSupport(): void {
		this.registerView(
			MERMAID_VIEW_TYPE,
			(leaf) => new MermaidView(leaf, (file) => void this.convertToCanvas(file), () => this.settings.mermaidPngScale)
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
		viewCommand("mermaid-toggle-source", "Toggle Mermaid source", (view) => view.toggleSource());
		for (const format of ["png", "svg", "pdf"] as const) {
			this.addCommand({
				id: `mermaid-export-${format}`,
				name: `Export Mermaid diagram as ${format.toUpperCase()}`,
				checkCallback: (checking) => {
					const file = this.app.workspace.getActiveFile();
					if (!file || !MERMAID_EXTENSIONS.includes(file.extension)) return false;
					if (!checking) void exportWithNotice(this.app, file, format, this.settings.mermaidPngScale);
					return true;
				},
			});
		}
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFile) || !MERMAID_EXTENSIONS.includes(file.extension)) return;
				for (const format of ["png", "svg", "pdf"] as const) {
					menu.addItem((item) =>
						item
							.setSection("action")
							.setIcon("image-down")
							.setTitle(`Export as ${format.toUpperCase()}`)
							.onClick(() => void exportWithNotice(this.app, file, format, this.settings.mermaidPngScale))
					);
				}
			})
		);

		this.addCommand({
			id: "mermaid-convert-to-canvas",
			name: "Convert Mermaid diagram to canvas",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || !MERMAID_EXTENSIONS.includes(file.extension)) return false;
				if (!checking) void this.convertToCanvas(file);
				return true;
			},
		});

		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (!this.settings.syncMermaidCanvas) return;
				if (file instanceof TFile && MERMAID_EXTENSIONS.includes(file.extension)) this.scheduleCanvasSync(file);
			})
		);
	}

	private canvasSyncTimers = new Map<string, number>();

	/** Waits for a burst of saves to settle, then brings the diagram's canvas in line. */
	private scheduleCanvasSync(file: TFile): void {
		window.clearTimeout(this.canvasSyncTimers.get(file.path));
		const timer = window.setTimeout(() => {
			this.canvasSyncTimers.delete(file.path);
			syncCanvas(this.app, file, false).catch((err) => log(`Could not sync the canvas of ${file.path}.`, err));
		}, 300);
		this.canvasSyncTimers.set(file.path, timer);
	}

	private async convertToCanvas(file: TFile): Promise<void> {
		try {
			const canvas = await syncCanvas(this.app, file, true);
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

	/**
	 * Rebuild the cast roster from the script a breakdown came from.
	 *
	 * The storyboard commands can be run straight from Breakdown.md, which has
	 * no script in front of it. A Fountain script declares no links, so the
	 * table alone no longer carries enough to resolve a name, and the breakdown
	 * records where it came from for exactly this.
	 */
	private async rosterForBreakdown(breakdownFile: TFile): Promise<string[]> {
		const path = this.app.metadataCache.getFileCache(breakdownFile)?.frontmatter?.script;
		if (typeof path !== "string") return [];

		const script = this.app.vault.getAbstractFileByPath(path);
		if (!(script instanceof TFile)) {
			log(`Breakdown points at a script that is gone: ${path}`);
			return [];
		}
		return extractRoster(parseFountain(await this.app.vault.read(script)));
	}

	private async runShotBreakdown(
		scriptFile: TFile,
		notice: Notice
	): Promise<{ shots: Shot[]; roster: string[]; breakdownFile: TFile; sceneVaultPath: string }> {
		const source = await this.app.vault.read(scriptFile);
		// Notes and boneyard are dropped by the spec, so the model never sees them.
		const scriptText = toPlainScript(source);
		if (!scriptText) {
			throw new Error("The current note is empty.");
		}

		// The cast comes from the script structure; Fountain declares no links.
		const parsed = parseFountain(source);
		const roster = extractRoster(parsed);
		const locations = parsed.locations;

		const chunks = splitScriptIntoChunks(scriptText, this.settings.breakdownChunkSize);
		const wordCount = scriptText.split(/\s+/).length;
		log(`${wordCount} words -> ${chunks.length} chunk(s) -> ${chunks.length} Ollama request(s).`);

		let shots: Shot[] = [];
		for (let c = 0; c < chunks.length; c++) {
			const chunk = chunks[c];
			const chunkWords = chunk.trim().split(/\s+/).length;
			const chunkLabel = chunks.length > 1 ? ` (part ${c + 1}/${chunks.length})` : "";
			log(`Chunk ${c + 1}/${chunks.length}: ${chunkWords} words, sending to Ollama (${MODEL})…`);
			const chunkShots = await generateShotBreakdown(
				this.ollamaHost,
				MODEL,
				chunk,
				this.settings.breakdownLanguage,
				this.settings.breakdownCustomInstructions,
				(msg) => notice.setMessage(`Slate: ${msg}${chunkLabel}`)
			);
			log(`Chunk ${c + 1}/${chunks.length}: ${chunkShots.length} shots returned.`);
			shots.push(...chunkShots);
		}

		shots = shots.map((s, i) => ({ ...s, number: i + 1 }));
		log(`Breakdown complete: ${shots.length} total shots.`);

		const baseName = scriptFile.basename;
		const folder = resolveOutputFolder(scriptFile, this.settings.breakdownOutputFolder);
		const sceneVaultPath = normalizePath(`${folder}/${baseName}`);
		const breakdownVaultPath = normalizePath(`${sceneVaultPath}/Breakdown.md`);

		await ensureVaultFolder(sceneVaultPath, this.app);

		const linkable = [...roster, ...locations].filter((name) =>
			Boolean(this.app.metadataCache.getFirstLinkpathDest(name, scriptFile.path))
		);
		const table = buildMarkdownTable(shots, linkable);
		const body = inlineTitle(this.app)
			? table
			: `# ${baseName} - Shot breakdown\n\n${table}`;
		// Recorded so the standalone storyboard commands can rebuild the cast roster.
		const content = `---\nscript: "${scriptFile.path}"\n---\n\n${body}`;

		const existing = this.app.vault.getAbstractFileByPath(breakdownVaultPath);
		let breakdownFile: TFile;
		if (existing instanceof TFile) {
			await this.app.vault.modify(existing, content);
			breakdownFile = existing;
		} else {
			breakdownFile = await this.app.vault.create(breakdownVaultPath, content);
		}

		return { shots, roster, breakdownFile, sceneVaultPath };
	}

	private async runStoryboard(
		shots: Shot[],
		roster: string[],
		sceneVaultPath: string,
		sceneName: string,
		notice: Notice
	): Promise<void> {
		const storyboardFolderVaultPath = normalizePath(`${sceneVaultPath}/Storyboard`);
		const rendersVaultPath = normalizePath(`${storyboardFolderVaultPath}/Renders`);
		const promptsVaultPath = normalizePath(`${storyboardFolderVaultPath}/Prompts`);
		const storyboardNotePath = normalizePath(`${sceneVaultPath}/Storyboard.md`);
		const vaultBasePath = (this.app.vault.adapter as any).basePath as string;
		const sceneDiskPath = join(vaultBasePath, sceneVaultPath);
		const rendersDiskPath = join(vaultBasePath, rendersVaultPath);

		await ensureVaultFolder(storyboardFolderVaultPath, this.app);
		await ensureVaultFolder(rendersVaultPath, this.app);
		await ensureVaultFolder(promptsVaultPath, this.app);

		const tempDir = await mkdtemp(join(tmpdir(), "slate-"));

		try {
			notice.setMessage("Slate: Collecting links…");
			const linkContents = await collectLinkContents(shots, roster, this.app);
			log(`Found ${linkContents.length} wikilink(s) to summarize.`);
			notice.setMessage("Slate: Summarizing links…");
			if (linkContents.length > 0) {
				log(`Sending ${linkContents.length} link(s) to Ollama for summarization…`);
			}
			const linkSummaries = await summarizeLinks(
				this.ollamaHost,
				MODEL,
				linkContents
			);
			log(`Link summarization done: ${Object.keys(linkSummaries).length} summary/summaries.`);

			const shotNames = shots.map((s) =>
				(this.settings.storyboardImageName || "Shot #").replace("#", String(s.number))
			);

			const resolvedDescriptions = shots.map((s) => {
				const shotText = `${s.scene} ${s.action} ${s.description} ${s.dialog ?? ""}`;
				const present = new Set(namesIn(shotText, Object.keys(linkSummaries)));
				const featured = Object.entries(linkSummaries).filter(([name]) => present.has(name));

				const sentences: string[] = [];

				if (featured.length > 0) {
					sentences.push(featured.map(([, summary]) => summary).join(" "));
				}

				sentences.push(`${stripLinks(s.action)} ${stripLinks(s.description)}`.trim());

				sentences.push(`Framing: ${normalizeDashes(stripLinks(s.camera))}.`);

				if (s.dialog) {
					sentences.push(`Display this spoken line as legible on-screen text: "${stripLinks(s.dialog)}"`);
				}

				return sentences.join(" ");
			});

			for (let i = 0; i < shots.length; i++) {
				const promptVaultPath = normalizePath(`${promptsVaultPath}/${shotNames[i]}.md`);
				const promptContent = buildShotPrompt(shots[i], linkSummaries, this.settings, shotNames[i], rendersVaultPath, sceneVaultPath);
				const existing = this.app.vault.getAbstractFileByPath(promptVaultPath);
				if (existing instanceof TFile) {
					await this.app.vault.modify(existing, promptContent);
				} else {
					await this.app.vault.create(promptVaultPath, promptContent);
				}
			}

			const outputAsImage = this.settings.storyboardOutputType === "image";

			if (!outputAsImage) {
				const noteContent = inlineTitle(this.app)
					? buildGalleryNote(rendersVaultPath)
					: `# ${sceneName} - Storyboard\n\n${buildGalleryNote(rendersVaultPath)}`;
				const existingNote = this.app.vault.getAbstractFileByPath(storyboardNotePath);
				let storyboardFile: TFile;
				if (existingNote instanceof TFile) {
					await this.app.vault.modify(existingNote, noteContent);
					storyboardFile = existingNote;
				} else {
					storyboardFile = await this.app.vault.create(storyboardNotePath, noteContent);
				}
				await this.app.workspace.getLeaf(false).openFile(storyboardFile);
			}

			log(`Starting image generation: ${shots.length} shot(s) via mflux (${this.settings.mfluxModel}).`);
			const generatedImages = await generateStoryboardImages(
				shots,
				tempDir,
				this.settings,
				vaultBasePath,
				(msg, i, total) => notice.setMessage(`Slate: ${msg} (${i + 1}/${total})`),
				async ({ filePath, shot }) => {
					const idx = shots.findIndex((s) => s.number === shot.number);
					await copyFile(filePath, join(rendersDiskPath, `${shotNames[idx]}.png`));
				},
				resolvedDescriptions
			);

			if (outputAsImage) {
				notice.setMessage("Slate: Compositing storyboard image…");
				const imagePaths = generatedImages.map((_, i) =>
					join(rendersDiskPath, `${shotNames[i]}.png`)
				);
				const columns = calculateColumns(
					imagePaths.length,
					this.settings.mfluxWidth,
					this.settings.mfluxHeight,
					this.settings.storyboardTilePadding,
					this.settings.storyboardTileOrientation ?? "portrait"
				);
				const tileDiskPath = join(sceneDiskPath, "Storyboard.png");
				await tileImages(
					imagePaths,
					tileDiskPath,
					columns,
					this.settings.storyboardTilePadding,
					this.settings.storyboardTileBackground
				);
			}
		} finally {
			await rm(tempDir, { recursive: true, force: true });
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

function reportError(err: unknown): void {
	new Notice(`Slate error: ${err instanceof Error ? err.message : String(err)}`, 8000);
	console.error("[Slate]", err);
}

function resolveOutputFolder(sourceFile: TFile, outputFolderSetting: string): string {
	const raw = outputFolderSetting.trim();
	if (!raw) {
		return sourceFile.parent?.path ?? "";
	}
	if (raw.startsWith("/")) {
		return normalizePath(raw.slice(1));
	}
	const sourceFolder = sourceFile.parent?.path ?? "";
	return normalizePath(sourceFolder ? `${sourceFolder}/${raw}` : raw);
}

async function ensureVaultFolder(vaultPath: string, app: App): Promise<void> {
	if (!app.vault.getAbstractFileByPath(vaultPath)) {
		await app.vault.createFolder(vaultPath);
	}
}

const STRIP_LINKS_RE = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const stripLinks = (text: string) => text.replace(STRIP_LINKS_RE, "$1");
const normalizeDashes = (text: string) => text.replace(/\s*[—–]\s*/g, " - ");

function buildShotPrompt(
	shot: Shot,
	linkSummaries: Record<string, string>,
	settings: SlateSettings,
	shotName: string,
	storyboardFolderVaultPath: string,
	sceneVaultPath: string
): string {
	const body: string[] = [];

	const shotText = `${shot.scene} ${shot.action} ${shot.description} ${shot.dialog ?? ""}`;
	const present = new Set(namesIn(shotText, Object.keys(linkSummaries)));
	const featured = Object.entries(linkSummaries).filter(([name]) => present.has(name));

	if (settings.mfluxPromptHeader) {
		body.push(settings.mfluxPromptHeader.trim());
	}
	body.push(stripLinks(shot.scene));
	body.push(normalizeDashes(stripLinks(shot.camera)));
	body.push(stripLinks(shot.action));
	body.push(stripLinks(shot.description));
	if (shot.dialog) {
		body.push(stripLinks(shot.dialog));
	}
	if (featured.length > 0) {
		body.push(featured.map(([name, summary]) => `${name}: ${summary}`).join("\n\n"));
	}

	const imageEmbed = `![[${storyboardFolderVaultPath}/${shotName}.png]]`;
	const breakdownLink = `[[${sceneVaultPath}/Breakdown|← Breakdown]]`;

	return `\`\`\`\n${body.join("\n\n")}\n\`\`\`\n\n${imageEmbed}\n\n${breakdownLink}`;
}

function buildMarkdownTable(shots: Shot[], names: string[]): string {
	const header =
		"| # | Scene | Camera | Action | Description | Dialog |\n" +
		"|---|-------|--------|--------|-------------|--------|";

	const link = (text: string) => esc(linkNames(text, names));
	const rows = shots.map((s) =>
		`| ${s.number} | ${link(s.scene)} | ${esc(s.camera)} | ${link(s.action)} | ${link(s.description)} | ${link(s.dialog ?? "")} |`
	);

	return [header, ...rows].join("\n");
}

function esc(value: string | undefined | null): string {
	return (value ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** Returns true when Obsidian is configured to show the filename as an inline title. */
function inlineTitle(app: App): boolean {
	return (app.vault as any).config?.showInlineTitle !== false;
}

function buildGalleryNote(storyboardFolderVaultPath: string): string {
	return `\`\`\`img-gallery\ntype: vertical\nsort: asc\ncolumns: 1\npath: "${storyboardFolderVaultPath}"\n\`\`\``;
}

function parseShotsFromTable(content: string): Shot[] {
	const lines = content.split("\n");
	const shots: Shot[] = [];

	let colScene = 2, colCamera = 3, colAction = 4, colDesc = 5, colDialog = 6;
	for (const line of lines) {
		if (!line.startsWith("|")) continue;
		const cells = line.split("|").map((c) => c.trim().toLowerCase());
		if (cells.includes("scene") && cells.includes("action")) {
			colScene  = cells.indexOf("scene");
			colCamera = cells.indexOf("camera");
			colAction = cells.indexOf("action");
			colDesc   = cells.indexOf("description");
			colDialog = cells.indexOf("dialog");
			break;
		}
	}

	for (const line of lines) {
		if (!line.startsWith("|")) continue;
		const cells = line.split("|").map((c) => c.trim());
		const num = parseInt(cells[1]);
		if (isNaN(num)) continue;

		shots.push({
			number: num,
			scene:       cells[colScene]  ?? "",
			camera:      cells[colCamera] ?? "",
			action:      cells[colAction] ?? "",
			description: cells[colDesc]   ?? "",
			dialog:      cells[colDialog] || undefined,
		});
	}

	return shots;
}
