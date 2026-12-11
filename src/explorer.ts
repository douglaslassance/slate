// Hide folders with nothing to show in them, through the file explorer's own filter.

import type { App } from "obsidian";

/** A vault entry as the filter reads it: `children` marks a folder, `extension` a file. */
export interface VaultEntry {
	extension?: string;
	children?: VaultEntry[];
}

/** A row in the file explorer tree, as much of one as the filter reads. */
export interface ExplorerItem {
	file?: VaultEntry;
}

export type ExplorerFilter = (item: ExplorerItem) => boolean;

/** Whether a file of this extension is worth keeping its folder for. */
export type Counts = (extension: string) => boolean;

/** The explorer's tree, as much of it as the filter needs. */
export interface ExplorerTree {
	filter?: ExplorerFilter | null;
	setSearchFilter(filter: ExplorerFilter | null): void;
}

/** The extensions written in a setting, bare and lowercased: ".PNG, jpg" is png and jpg. */
export function parseFileTypes(list: string): Set<string> {
	return new Set(
		list
			.split(/[,\s]+/)
			.map((type) => type.replace(/^\./, "").toLowerCase())
			.filter(Boolean)
	);
}

/** True when any file sits in this folder or below it, whatever its type. */
export function holdsFile(folder: VaultEntry): boolean {
	return (folder.children ?? []).some((child) => (child.children ? holdsFile(child) : true));
}

/**
 * The filter: a file that counts, or a folder holding no files at all.
 *
 * The tree keeps a folder whose own row or any descendant passes, so passing
 * the files that count and nothing else leaves exactly the folders that hold
 * one, at any depth. Keeping the empty ones stops a folder you have just made
 * from vanishing under its own rename field.
 */
export function folderFilter(counts: Counts): ExplorerFilter {
	return (item) => {
		const entry = item.file;
		if (!entry) return true;
		if (entry.children) return !holdsFile(entry);
		return counts(entry.extension ?? "");
	};
}

interface Installed {
	restore: ExplorerTree["setSearchFilter"];
	filter: ExplorerFilter;
}

const installed = new WeakMap<ExplorerTree, Installed>();

/** True when this tree is already hiding its empty folders. */
export function hidesEmptyFolders(tree: ExplorerTree): boolean {
	return installed.has(tree);
}

/**
 * Hide every folder worth nothing, by what `counts` as content.
 *
 * Obsidian reapplies the filter on each sort, which is every create, delete and
 * rename, so nothing else needs watching. The search box owns the same filter
 * slot and clears it to null between queries, which is where ours goes back in.
 * A live query is left to itself, so a folder stays findable by name.
 */
export function hideEmptyFolders(tree: ExplorerTree, counts: Counts): void {
	if (hidesEmptyFolders(tree)) return;

	const restore = tree.setSearchFilter;
	const filter = folderFilter(counts);
	installed.set(tree, { restore, filter });
	tree.setSearchFilter = function (search: ExplorerFilter | null) {
		restore.call(this, search ?? filter);
	};
	tree.setSearchFilter(tree.filter ?? null);
}

/** Put the tree's own filtering back. */
export function showAllFolders(tree: ExplorerTree): void {
	const ours = installed.get(tree);
	if (!ours) return;

	installed.delete(tree);
	tree.setSearchFilter = ours.restore;
	tree.setSearchFilter(tree.filter === ours.filter ? null : tree.filter ?? null);
}

/**
 * The tree behind every open file explorer.
 *
 * None of this is public API, so a view that no longer carries a tree is
 * skipped rather than trusted.
 */
export function explorerTrees(app: App): ExplorerTree[] {
	return app.workspace
		.getLeavesOfType("file-explorer")
		.map((leaf) => (leaf.view as unknown as { tree?: ExplorerTree }).tree)
		.filter((tree): tree is ExplorerTree => typeof tree?.setSearchFilter === "function");
}

/** The first free `Untitled`, `Untitled 1` and on in `folder`, as Obsidian names a new note. */
export function untitledPath(folder: string, extension: string, taken: (path: string) => boolean): string {
	const base = folder === "/" || folder === "" ? "" : `${folder}/`;
	for (let n = 0; ; n++) {
		const path = `${base}Untitled${n ? ` ${n}` : ""}.${extension}`;
		if (!taken(path)) return path;
	}
}
