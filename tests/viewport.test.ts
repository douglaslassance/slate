/**
 * Offline tests for the Mermaid canvas's pan and zoom maths.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_SCALE, MIN_SCALE, fitted, stepScale, zoomAt } from "../src/viewport.ts";

test("zooming keeps the content under the pointer still", () => {
	const view = { x: 40, y: -120, scale: 0.5 };
	const pointer = { x: 300, y: 200 };
	const before = { x: (pointer.x - view.x) / view.scale, y: (pointer.y - view.y) / view.scale };

	const zoomed = zoomAt(view, 3, pointer.x, pointer.y);
	const after = { x: (pointer.x - zoomed.x) / zoomed.scale, y: (pointer.y - zoomed.y) / zoomed.scale };

	assert.equal(zoomed.scale, 1.5);
	assert.ok(Math.abs(after.x - before.x) < 1e-9);
	assert.ok(Math.abs(after.y - before.y) < 1e-9);
});

test("zoom stays within its limits", () => {
	assert.equal(zoomAt({ x: 0, y: 0, scale: 1 }, 1000, 0, 0).scale, MAX_SCALE);
	assert.equal(zoomAt({ x: 0, y: 0, scale: 1 }, 0.0001, 0, 0).scale, MIN_SCALE);
});

test("a tall diagram fits by its height and sits in the middle", () => {
	const view = fitted({ width: 866, height: 2920 }, { width: 1200, height: 768 }, 48);
	assert.ok(Math.abs(view.scale - (768 - 96) / 2920) < 1e-9);
	assert.ok(Math.abs(view.x - (1200 - 866 * view.scale) / 2) < 1e-9);
	assert.equal(view.y, 48);
});

test("a small diagram fits no larger than the cap", () => {
	assert.equal(fitted({ width: 100, height: 80 }, { width: 1200, height: 768 }, 48, 1).scale, 1);
});

test("zoom steps land on 100% from either side", () => {
	assert.equal(stepScale(0.8, 1), 1);
	assert.equal(stepScale(1.2, -1), 1);
	assert.equal(stepScale(1, 1), 1.25);
	assert.equal(stepScale(1, -1), 0.75);
	assert.equal(stepScale(MAX_SCALE, 1), MAX_SCALE);
});
