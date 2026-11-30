// Pan and zoom maths for the Mermaid canvas, free of the DOM.

/** Puts content point `p` on screen at `x + p * scale`, in CSS pixels from the canvas's top left. */
export interface View {
	x: number;
	y: number;
	scale: number;
}

export interface Size {
	width: number;
	height: number;
}

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 16;

const STEPS = [0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16];

export function clampScale(scale: number): number {
	return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** Zooms by `factor`, keeping the screen point (x, y) over the same content. */
export function zoomAt(view: View, factor: number, x: number, y: number): View {
	const scale = clampScale(view.scale * factor);
	const k = scale / view.scale;
	return { scale, x: x - (x - view.x) * k, y: y - (y - view.y) * k };
}

export function zoomTo(view: View, scale: number, x: number, y: number): View {
	return zoomAt(view, scale / view.scale, x, y);
}

/** The next preset zoom level up (direction 1) or down (direction -1). */
export function stepScale(scale: number, direction: 1 | -1): number {
	const next =
		direction > 0
			? STEPS.find((step) => step > scale * 1.001)
			: [...STEPS].reverse().find((step) => step < scale / 1.001);
	return next ?? (direction > 0 ? MAX_SCALE : MIN_SCALE);
}

export function centered(size: Size, box: Size, scale: number): View {
	return {
		scale,
		x: (box.width - size.width * scale) / 2,
		y: (box.height - size.height * scale) / 2,
	};
}

/** The view that shows all of `size` inside `box`, `padding` pixels from its edges. */
export function fitted(size: Size, box: Size, padding: number, maxScale = MAX_SCALE): View {
	const scale = clampScale(
		Math.min((box.width - 2 * padding) / size.width, (box.height - 2 * padding) / size.height, maxScale)
	);
	return centered(size, box, scale);
}
