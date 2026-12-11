/**
 * Offline tests for the file explorer's empty folder filter.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
	type Counts,
	type ExplorerFilter,
	type VaultEntry,
	folderFilter,
	hideEmptyFolders,
	hidesEmptyFolders,
	holdsFile,
	parseFileTypes,
	untitledPath,
	showAllFolders,
} from "../src/explorer.ts";

/** Notes and scripts are content here; images are ignored and .psd is unopenable. */
const counts: Counts = (extension) => ["md", "fountain"].includes(extension);

const file = (extension: string): VaultEntry => ({ extension });

const folder = (...children: VaultEntry[]): VaultEntry => ({ children });

const row = (entry: VaultEntry) => ({ file: entry });

/** Stands in for the explorer's tree, which owns a single filter slot. */
class FakeTree {
	filter: ExplorerFilter | null = null;

	setSearchFilter(filter: ExplorerFilter | null): void {
		this.filter = filter;
	}
}

test("file types are read bare, however they are written", () => {
	assert.deepEqual([...parseFileTypes(".PNG, jpg  jpeg,")], ["png", "jpg", "jpeg"]);
	assert.deepEqual([...parseFileTypes("   ")], []);
});

test("a file is judged by its own type", () => {
	const filter = folderFilter(counts);

	assert.equal(filter(row(file("md"))), true);
	assert.equal(filter(row(file("fountain"))), true);
	assert.equal(filter(row(file("png"))), false);
	assert.equal(filter(row(file("psd"))), false);
});

test("a folder leaves the verdict to its files, unless it holds none", () => {
	const filter = folderFilter(counts);

	assert.equal(filter(row(folder(file("md")))), false);
	assert.equal(filter(row(folder(file("png")))), false);
	assert.equal(filter(row(folder())), true);
	assert.equal(filter(row(folder(folder(), folder()))), true);
});

test("a file anywhere below counts as held", () => {
	assert.equal(holdsFile(folder()), false);
	assert.equal(holdsFile(folder(folder(folder()))), false);
	assert.equal(holdsFile(folder(folder(file("png")))), true);
});

test("the filter goes in where the explorer has none", () => {
	const tree = new FakeTree();

	hideEmptyFolders(tree, counts);

	assert.equal(typeof tree.filter, "function");
	assert.equal(hidesEmptyFolders(tree), true);
});

test("a search keeps its own filter, and clearing it brings ours back", () => {
	const tree = new FakeTree();
	hideEmptyFolders(tree, counts);
	const ours = tree.filter;

	const search: ExplorerFilter = () => true;
	tree.setSearchFilter(search);
	assert.equal(tree.filter, search);

	tree.setSearchFilter(null);
	assert.equal(tree.filter, ours);
});

test("installing twice still comes off in one go", () => {
	const tree = new FakeTree();
	hideEmptyFolders(tree, counts);
	hideEmptyFolders(tree, counts);

	showAllFolders(tree);

	assert.equal(tree.filter, null);
	assert.equal(hidesEmptyFolders(tree), false);
	tree.setSearchFilter(null);
	assert.equal(tree.filter, null);
});

test("coming off during a search leaves the search alone", () => {
	const tree = new FakeTree();
	hideEmptyFolders(tree, counts);
	const search: ExplorerFilter = () => true;
	tree.setSearchFilter(search);

	showAllFolders(tree);

	assert.equal(tree.filter, search);
});

test("coming off when it never went on changes nothing", () => {
	const tree = new FakeTree();
	const search: ExplorerFilter = () => true;
	tree.setSearchFilter(search);

	showAllFolders(tree);

	assert.equal(tree.filter, search);
});

test("a new file takes the first free untitled name in its folder", () => {
	const taken = new Set(["Untitled.fountain", "scripts/Untitled.fountain", "scripts/Untitled 1.fountain"]);
	const has = (path: string) => taken.has(path);
	assert.equal(untitledPath("/", "fountain", has), "Untitled 1.fountain");
	assert.equal(untitledPath("scripts", "fountain", has), "scripts/Untitled 2.fountain");
	assert.equal(untitledPath("drafts", "fountain", has), "drafts/Untitled.fountain");
});
