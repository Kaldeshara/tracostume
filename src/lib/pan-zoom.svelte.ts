// Zoom and pan of an SVG drawing by changing its viewBox (units stay in cm): pinch with two
// fingers, wheel, drag on empty space, and buttons. Browser state, no library.

export type ViewBox = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

export class PanZoom {
	/** The whole drawing, with its margin: what "fit" shows. */
	bounds: ViewBox;
	view = $state<ViewBox>({ x: 0, y: 0, width: 1, height: 1 });

	#pointers = new Map<number, Point>();
	#pinchStart: { distance: number; view: ViewBox; centre: Point } | null = null;
	#panStart: { pointer: Point; view: ViewBox } | null = null;

	constructor(bounds: ViewBox) {
		this.bounds = bounds;
		this.view = { ...bounds };
	}

	get zoom() {
		return this.bounds.width / this.view.width;
	}

	get canZoomIn() {
		return this.zoom < MAX_ZOOM - 0.01;
	}

	get canZoomOut() {
		return this.zoom > MIN_ZOOM + 0.01;
	}

	setBounds(bounds: ViewBox) {
		const same =
			bounds.x === this.bounds.x &&
			bounds.y === this.bounds.y &&
			bounds.width === this.bounds.width &&
			bounds.height === this.bounds.height;
		this.bounds = bounds;
		if (!same) this.fit();
	}

	fit() {
		this.view = { ...this.bounds };
	}

	/** Zooms by `factor` (> 1 zooms in) keeping `centre` (drawing units) in place. */
	zoomAt(factor: number, centre: Point = this.#centre(this.view)) {
		const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
		const width = this.bounds.width / zoom;
		const height = this.bounds.height / zoom;
		const ratio = width / this.view.width;
		this.view = this.#clamp({
			x: centre.x - (centre.x - this.view.x) * ratio,
			y: centre.y - (centre.y - this.view.y) * ratio,
			width,
			height
		});
	}

	/** Moves the view by a distance in drawing units. */
	panBy(dx: number, dy: number) {
		this.view = this.#clamp({ ...this.view, x: this.view.x + dx, y: this.view.y + dy });
	}

	/** Drawing units per screen pixel for an element showing the view with "meet" scaling. */
	unitsPerPixel(element: Element) {
		const rect = element.getBoundingClientRect();
		if (!rect.width || !rect.height) return 1;
		return Math.max(this.view.width / rect.width, this.view.height / rect.height);
	}

	/** Screen point → drawing units, for an element showing the view centred with "meet" scaling. */
	toDrawing(element: Element, clientX: number, clientY: number): Point {
		const rect = element.getBoundingClientRect();
		const scale = this.unitsPerPixel(element);
		const offsetX = (rect.width * scale - this.view.width) / 2;
		const offsetY = (rect.height * scale - this.view.height) / 2;
		return {
			x: this.view.x - offsetX + (clientX - rect.left) * scale,
			y: this.view.y - offsetY + (clientY - rect.top) * scale
		};
	}

	/** Background pointer down: starts a pan, or a pinch with the second finger. */
	pointerDown(element: Element, event: PointerEvent) {
		this.#pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (this.#pointers.size === 2) {
			const [a, b] = [...this.#pointers.values()];
			this.#panStart = null;
			this.#pinchStart = {
				distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
				view: { ...this.view },
				centre: this.toDrawing(element, (a.x + b.x) / 2, (a.y + b.y) / 2)
			};
		} else if (this.#pointers.size === 1) {
			this.#panStart = { pointer: { x: event.clientX, y: event.clientY }, view: { ...this.view } };
		}
	}

	/** Returns true when the move was used for a pan or a pinch. */
	pointerMove(element: Element, event: PointerEvent) {
		if (!this.#pointers.has(event.pointerId)) return false;
		this.#pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (this.#pinchStart && this.#pointers.size >= 2) {
			const [a, b] = [...this.#pointers.values()];
			const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
			const start = this.#pinchStart;
			this.view = start.view;
			this.zoomAt(distance / start.distance, start.centre);
			return true;
		}
		if (this.#panStart) {
			const scale = this.unitsPerPixel(element);
			const start = this.#panStart;
			this.view = this.#clamp({
				...start.view,
				x: start.view.x - (event.clientX - start.pointer.x) * scale,
				y: start.view.y - (event.clientY - start.pointer.y) * scale
			});
			return true;
		}
		return false;
	}

	pointerUp(event: PointerEvent) {
		this.#pointers.delete(event.pointerId);
		if (this.#pointers.size < 2) this.#pinchStart = null;
		if (this.#pointers.size === 0) this.#panStart = null;
	}

	wheel(element: Element, event: WheelEvent) {
		event.preventDefault();
		this.zoomAt(
			Math.exp(-event.deltaY * 0.0015),
			this.toDrawing(element, event.clientX, event.clientY)
		);
	}

	#centre(view: ViewBox): Point {
		return { x: view.x + view.width / 2, y: view.y + view.height / 2 };
	}

	/** Keeps part of the drawing in view. */
	#clamp(view: ViewBox): ViewBox {
		const { bounds } = this;
		const clampAxis = (start: number, size: number, min: number, total: number) =>
			size >= total ? min + (total - size) / 2 : Math.min(Math.max(start, min), min + total - size);
		return {
			...view,
			x: clampAxis(view.x, view.width, bounds.x, bounds.width),
			y: clampAxis(view.y, view.height, bounds.y, bounds.height)
		};
	}
}
