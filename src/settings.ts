import { App, PluginSettingTab, Setting } from "obsidian";
import type SlatePlugin from "./main";
import type { DiagramDirection } from "./mermaid-flowchart.ts";

export interface SlateSettings {
	hideEmptyFolders: boolean;
	ignoredFileTypes: string;

	syncMermaidCanvas: boolean;
	mermaidPngScale: number;
	diagramDirection: DiagramDirection;

	formatFountainOnSave: boolean;
}

export const DEFAULT_SETTINGS: SlateSettings = {
	hideEmptyFolders: false,
	ignoredFileTypes: "",

	syncMermaidCanvas: true,
	mermaidPngScale: 1,
	diagramDirection: "file",

	formatFountainOnSave: false,
};

export class SlateSettingTab extends PluginSettingTab {
	plugin: SlatePlugin;

	constructor(app: App, plugin: SlatePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl("h2", { text: "File explorer" });

		new Setting(containerEl)
			.setName("Hide empty folders")
			.setDesc(
				"Hide folders that hold no file Obsidian can open, counting files at any depth. " +
				"Obsidian already hides the files themselves unless \"Detect all file extensions\" is on under Files and links, which leaves the folder behind looking empty. " +
				"A folder with no files in it at all stays, so a folder is never hidden the moment you make it."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.hideEmptyFolders)
					.onChange(async (value) => {
						this.plugin.settings.hideEmptyFolders = value;
						await this.plugin.saveSettings();
						this.plugin.syncExplorerFilter(true);
						ignoredSetting.settingEl.toggle(value);
					})
			);

		const ignoredSetting = new Setting(containerEl)
			.setName("Ignored file types")
			.setDesc(
				"Extensions to leave out of the explorer, on top of the ones Obsidian hides itself. " +
				"A folder holding nothing else goes away with them."
			)
			.addText((text) =>
				text
					.setPlaceholder("png, jpg")
					.setValue(this.plugin.settings.ignoredFileTypes)
					.onChange(async (value) => {
						this.plugin.settings.ignoredFileTypes = value;
						await this.plugin.saveSettings();
						this.plugin.syncExplorerFilter(true);
					})
			);
		ignoredSetting.settingEl.toggle(this.plugin.settings.hideEmptyFolders);

		containerEl.createEl("h2", { text: "Diagrams" });

		new Setting(containerEl)
			.setName("Diagram direction")
			.setDesc("Which way Mermaid and DOT diagrams run. Each file can say, or every diagram runs the same way.")
			.addDropdown((dropdown) =>
				dropdown
					.addOptions({ file: "As the file says", TB: "Top to bottom", LR: "Left to right" })
					.setValue(this.plugin.settings.diagramDirection)
					.onChange(async (value) => {
						this.plugin.settings.diagramDirection = value as DiagramDirection;
						await this.plugin.saveSettings();
						this.plugin.redrawDiagrams();
					})
			);

		new Setting(containerEl)
			.setName("Keep canvases in sync")
			.setDesc(
				"Redraw the canvas beside a diagram file whenever the file changes, keeping cards where you moved them."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.syncMermaidCanvas)
					.onChange(async (value) => {
						this.plugin.settings.syncMermaidCanvas = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("PNG export scale")
			.setDesc("Pixels per diagram pixel in an exported PNG. SVG and PDF carry no resolution and ignore it.")
			.addSlider((slider) =>
				slider
					.setLimits(1, 6, 1)
					.setValue(this.plugin.settings.mermaidPngScale)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.mermaidPngScale = value;
						await this.plugin.saveSettings();
					})
			);

		containerEl.createEl("h2", { text: "Fountain integration" });

		new Setting(containerEl)
			.setName("Format on save")
			.setDesc(
				"Run \"Format Fountain\" when you save a .fountain file with Cmd/Ctrl+S. Obsidian's automatic background saves do not trigger it, because they do not go through the save command. Off by default, since formatting rewrites the file under your cursor."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.formatFountainOnSave)
					.onChange(async (value) => {
						this.plugin.settings.formatFountainOnSave = value;
						await this.plugin.saveSettings();
					})
			);
	}
}
