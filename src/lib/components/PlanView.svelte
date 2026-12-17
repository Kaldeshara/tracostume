<script lang="ts" module>
	import type { BoxKind, DoorSide } from '../../generated/prisma/enums';
	import type { Placed } from '../map';

	/** A placed storage unit as the map draws it. */
	export type MapUnit = Placed & {
		label: string;
		code: string;
		itemCount: number;
		shelf: string | null;
		updatedAt: string;
	};

	/** Fill, outline and text colour of each kind (palette classes, mirrored in dark mode). */
	export const KIND_STYLE: Record<BoxKind, string> = {
		PLASTIC_BOX: 'fill-sky-100 stroke-sky-600 text-sky-900',
		CARDBOARD_BOX: 'fill-amber-100 stroke-amber-600 text-amber-900',
		CANVAS_BAG: 'fill-emerald-100 stroke-emerald-600 text-emerald-900',
		RACK: 'fill-violet-100 stroke-violet-600 text-violet-900',
		OTHER: 'fill-stone-100 stroke-stone-500 text-stone-800'
	};

	/** Shortens a label to about `width` drawing units of text at `fontSize`. */
	export function fitLabel(label: string, width: number, fontSize: number) {
		const max = Math.floor(width / (fontSize * 0.56));
		if (max < 3) return '';
		return label.length <= max ? label : label.slice(0, max - 1).trimEnd() + '…';
	}

	export type DoorSideType = DoorSide;
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { kindLabel } from '#lib/format.ts';
	import {
		alignmentGuides,
		footprintOf,
		placementProblem,
		snapFloorPosition,
		stacksOf,
		type ContainerSize,
		type Guide
	} from '#lib/map.ts';
	import { PanZoom } from '#lib/pan-zoom.svelte.ts';
	import KindIcon from './KindIcon.svelte';

	// The container seen from above: back wall at the top, front at the bottom, x to the right.
	// Units sharing floor space are drawn as one stack. Keepers drag a stack to move it.
	let {
		container,
		doorSide,
		units,
		highlighted = {},
		matches = null,
		warnings = new Set<string>(),
		selectedId = null,
		editable = false,
		onselect,
		ondrop
	}: {
		container: ContainerSize;
		doorSide: DoorSide;
		units: MapUnit[];
		/** Unit id → number of the wanted pieces it holds. */
		highlighted?: Record<string, number>;
		/** Units matching the search, or null when there is no search. */
		matches?: Set<string> | null;
		/** Units drawn with a warning outline (outside the container, overlapping). */
		warnings?: Set<string>;
		selectedId?: string | null;
		editable?: boolean;
		onselect: (stack: MapUnit[] | null) => void;
		ondrop?: (stack: MapUnit[], dx: number, dy: number) => void;
	} = $props();

	const MARGIN_RATIO = 0.09;
	const margin = $derived(Math.max(container.widthCm, container.depthCm) * MARGIN_RATIO);
	const bounds = $derived({
		x: -margin,
		y: -margin,
		width: container.widthCm + 2 * margin,
		height: container.depthCm + 2 * margin
	});

	// svelte-ignore state_referenced_locally
	const pz = new PanZoom(bounds);
	$effect(() => pz.setBounds(bounds));

	let svg: SVGSVGElement | undefined = $state();
	let pixelWidth = $state(0);
	let pixelHeight = $state(0);

	/** Drawing units (cm) per screen pixel at the current zoom. */
	const cmPerPx = $derived(
		pixelWidth && pixelHeight
			? Math.max(pz.view.width / pixelWidth, pz.view.height / pixelHeight)
			: bounds.width / 360
	);
	const fontSize = $derived(12 * cmPerPx);
	const minHit = $derived(44 * cmPerPx);

	onMount(() => {
		if (!svg) return;
		const observer = new ResizeObserver(([entry]) => {
			pixelWidth = entry.contentRect.width;
			pixelHeight = entry.contentRect.height;
		});
		observer.observe(svg);
		const wheel = (event: WheelEvent) => svg && pz.wheel(svg, event);
		svg.addEventListener('wheel', wheel, { passive: false });
		return () => {
			observer.disconnect();
			svg?.removeEventListener('wheel', wheel);
		};
	});

	const stacks = $derived(stacksOf(units));
	const stackOf = (key: string) => stacks.find((stack) => stack[0].id === key) ?? null;

	type Drag = { key: string; dx: number; dy: number; invalid: boolean; guides: Guide[] };
	let drag = $state<Drag | null>(null);

	type Gesture = {
		pointerId: number;
		startX: number;
		startY: number;
		start: { x: number; y: number };
		key: string | null;
		mode: 'pending' | 'pan' | 'drag' | 'pinch';
	};
	let gesture: Gesture | null = null;
	let pressTimer: ReturnType<typeof setTimeout> | undefined;

	const DRAG_DISTANCE_PX = 6;
	const PRESS_TO_DRAG_MS = 300;

	function previewDrag(key: string, rawDx: number, rawDy: number): Drag | null {
		const stack = stackOf(key);
		if (!stack) return null;
		const ids = new Set(stack.map((unit) => unit.id));
		const others = units.filter((unit) => !ids.has(unit.id));
		const area = footprintOf(stack);
		const bottom = Math.min(...stack.map((unit) => unit.posZCm));
		const top = Math.max(...stack.map((unit) => unit.posZCm + unit.heightCm));
		const dragged = {
			id: '\u0000drag',
			kind: 'OTHER' as const,
			...area,
			posXCm: area.posXCm + rawDx,
			posYCm: area.posYCm + rawDy,
			posZCm: bottom,
			heightCm: top - bottom
		};
		const snapped = snapFloorPosition(dragged, others, container);
		const dx = snapped.posXCm - area.posXCm;
		const dy = snapped.posYCm - area.posYCm;
		const moved = stack.map((unit) => ({
			...unit,
			posXCm: unit.posXCm + dx,
			posYCm: unit.posYCm + dy
		}));
		const all = [...others, ...moved];
		const invalid = moved.some((unit) => placementProblem(unit, all, container) !== null);
		const guides = alignmentGuides({ ...dragged, ...snapped }, others);
		return { key, dx, dy, invalid, guides };
	}

	function stackKeyAt(target: EventTarget | null) {
		return (
			(target as Element | null)?.closest?.('[data-stack]')?.getAttribute('data-stack') ?? null
		);
	}

	function onpointerdown(event: PointerEvent) {
		if (!svg || (event.pointerType === 'mouse' && event.button !== 0)) return;
		svg.setPointerCapture(event.pointerId);
		pz.pointerDown(svg, event);
		if (gesture && gesture.pointerId !== event.pointerId) {
			// A second finger: pinch, whatever the first one was doing.
			clearTimeout(pressTimer);
			drag = null;
			gesture.mode = 'pinch';
			return;
		}
		const key = stackKeyAt(event.target);
		gesture = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			start: pz.toDrawing(svg, event.clientX, event.clientY),
			key,
			mode: 'pending'
		};
		if (key && editable && event.pointerType !== 'mouse') {
			pressTimer = setTimeout(() => {
				if (gesture?.mode !== 'pending') return;
				gesture.mode = 'drag';
				drag = previewDrag(key, 0, 0);
				navigator.vibrate?.(10);
			}, PRESS_TO_DRAG_MS);
		}
	}

	function onpointermove(event: PointerEvent) {
		if (!svg || !gesture) return;
		if (gesture.mode === 'pinch') {
			pz.pointerMove(svg, event);
			return;
		}
		if (event.pointerId !== gesture.pointerId) return;
		const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY);
		if (gesture.mode === 'pending' && distance > DRAG_DISTANCE_PX) {
			clearTimeout(pressTimer);
			gesture.mode = gesture.key && editable && event.pointerType === 'mouse' ? 'drag' : 'pan';
		}
		if (gesture.mode === 'pan') pz.pointerMove(svg, event);
		else if (gesture.mode === 'drag' && gesture.key) {
			const point = pz.toDrawing(svg, event.clientX, event.clientY);
			drag = previewDrag(gesture.key, point.x - gesture.start.x, point.y - gesture.start.y);
		}
	}

	function onpointerup(event: PointerEvent) {
		pz.pointerUp(event);
		clearTimeout(pressTimer);
		if (!gesture) return;
		if (gesture.mode === 'pinch') {
			if (event.pointerId === gesture.pointerId) gesture = null;
			return;
		}
		if (event.pointerId !== gesture.pointerId) return;
		if (gesture.mode === 'pending' && event.type === 'pointerup') {
			onselect(gesture.key ? stackOf(gesture.key) : null);
		} else if (gesture.mode === 'drag' && drag && (drag.dx || drag.dy)) {
			const stack = stackOf(drag.key);
			if (stack) ondrop?.(stack, drag.dx, drag.dy);
		}
		gesture = null;
		drag = null;
	}

	function onkeydown(event: KeyboardEvent, stack: MapUnit[]) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			onselect(stack);
		}
	}

	/** The unit named on a stack: the one matching the search or holding wanted pieces, else the top. */
	const shownUnit = (stack: MapUnit[]) =>
		stack.find((unit) => matches?.has(unit.id)) ??
		stack.find((unit) => (highlighted[unit.id] ?? 0) > 0) ??
		stack[stack.length - 1];
	const pieceCount = (stack: MapUnit[]) => stack.reduce((sum, unit) => sum + unit.itemCount, 0);
	const wanted = (stack: MapUnit[]) =>
		stack.reduce((sum, unit) => sum + (highlighted[unit.id] ?? 0), 0);
	const isDimmed = (stack: MapUnit[]) => {
		const searching = matches !== null;
		const highlighting = Object.keys(highlighted).length > 0;
		if (!searching && !highlighting) return false;
		const found = stack.some(
			(unit) => (searching && matches!.has(unit.id)) || (highlighted[unit.id] ?? 0) > 0
		);
		return !found;
	};
	const stackLabel = (stack: MapUnit[]) =>
		stack.length === 1
			? `${stack[0].label}, ${kindLabel(stack[0].kind)}, ${m.box_item_count({ count: stack[0].itemCount })}`
			: `${m.map_stack_units({ count: stack.length })}: ${stack.map((unit) => unit.label).join(', ')}`;

	// The door: a gap drawn on the wall named by the container settings.
	const door = $derived.by(() => {
		const { widthCm: W, depthCm: D } = container;
		const along = doorSide === 'FRONT' || doorSide === 'BACK';
		const length = Math.min(along ? W : D, 120);
		const start = ((along ? W : D) - length) / 2;
		switch (doorSide) {
			case 'FRONT':
				return { x1: start, y1: D, x2: start + length, y2: D, lx: W / 2, ly: D + margin * 0.6 };
			case 'BACK':
				return { x1: start, y1: 0, x2: start + length, y2: 0, lx: W / 2, ly: -margin * 0.4 };
			case 'LEFT':
				return { x1: 0, y1: start, x2: 0, y2: start + length, lx: -margin * 0.5, ly: D / 2 };
			case 'RIGHT':
				return { x1: W, y1: start, x2: W, y2: start + length, lx: W + margin * 0.5, ly: D / 2 };
		}
	});

	export function zoomIn() {
		pz.zoomAt(1.5);
	}
	export function zoomOut() {
		pz.zoomAt(1 / 1.5);
	}
	export function fit() {
		pz.fit();
	}
	export const canZoomIn = () => pz.canZoomIn;
	export const canZoomOut = () => pz.canZoomOut;
</script>

<svg
	bind:this={svg}
	viewBox="{pz.view.x} {pz.view.y} {pz.view.width} {pz.view.height}"
	preserveAspectRatio="xMidYMid meet"
	class="absolute inset-0 h-full w-full touch-none select-none"
	role="group"
	aria-label={m.map_plan_label()}
	{onpointerdown}
	{onpointermove}
	{onpointerup}
	onpointercancel={onpointerup}
>
	<!-- Floor and walls -->
	<rect
		x="0"
		y="0"
		width={container.widthCm}
		height={container.depthCm}
		class="fill-white stroke-stone-400"
		stroke-width="2"
		vector-effect="non-scaling-stroke"
	/>
	<line
		x1={door.x1}
		y1={door.y1}
		x2={door.x2}
		y2={door.y2}
		class="stroke-amber-500"
		stroke-width="6"
		stroke-linecap="round"
		vector-effect="non-scaling-stroke"
	/>
	<text
		x={door.lx}
		y={door.ly}
		text-anchor="middle"
		dominant-baseline="middle"
		class="fill-amber-700 font-semibold"
		font-size={fontSize}>{m.map_door()}</text
	>
	{#if doorSide !== 'BACK'}
		<text
			x={container.widthCm / 2}
			y={-margin * 0.4}
			text-anchor="middle"
			dominant-baseline="middle"
			class="fill-stone-500"
			font-size={fontSize}>{m.map_wall_back()}</text
		>
	{/if}

	{#each stacks as stack (stack[0].id)}
		{@const area = footprintOf(stack)}
		{@const count = wanted(stack)}
		{@const selected = stack.some((unit) => unit.id === selectedId)}
		{@const dragging = drag?.key === stack[0].id}
		{@const shown = shownUnit(stack)}
		{@const hitW = Math.max(area.widthCm, minHit)}
		{@const hitH = Math.max(area.depthCm, minHit)}
		<g
			data-stack={stack[0].id}
			role="button"
			tabindex="0"
			aria-label={stackLabel(stack)}
			aria-pressed={selected}
			class="cursor-pointer transition-opacity duration-150 outline-none {isDimmed(stack) &&
			!selected
				? 'opacity-35'
				: ''} {editable ? 'cursor-grab' : ''}"
			transform={dragging ? `translate(${drag!.dx} ${drag!.dy})` : undefined}
			onkeydown={(event) => onkeydown(event, stack)}
		>
			<rect
				x={area.posXCm + area.widthCm / 2 - hitW / 2}
				y={area.posYCm + area.depthCm / 2 - hitH / 2}
				width={hitW}
				height={hitH}
				fill="transparent"
			/>
			{#each stack as unit (unit.id)}
				<rect
					x={unit.posXCm}
					y={unit.posYCm}
					width={unit.widthCm}
					height={unit.depthCm}
					rx={Math.min(3, unit.widthCm / 6)}
					class="{KIND_STYLE[unit.kind]} {warnings.has(unit.id) ? '!stroke-red-600' : ''}"
					stroke-width={warnings.has(unit.id) ? 2 : 1}
					stroke-dasharray={warnings.has(unit.id) ? '4 3' : undefined}
					vector-effect="non-scaling-stroke"
				/>
			{/each}
			{#if count || selected || dragging}
				<rect
					x={area.posXCm}
					y={area.posYCm}
					width={area.widthCm}
					height={area.depthCm}
					rx="3"
					fill="none"
					class={dragging && drag!.invalid
						? 'stroke-red-600'
						: count
							? 'stroke-spotlight'
							: 'stroke-stone-900'}
					stroke-width={count ? 4 : 2.5}
					vector-effect="non-scaling-stroke"
				/>
			{/if}
			{#if area.widthCm / cmPerPx >= 30 && area.depthCm / cmPerPx >= 22}
				{@const iconSize = Math.min(fontSize * 1.3, area.depthCm * 0.5)}
				{@const pad = fontSize * 0.35}
				<g class={KIND_STYLE[shown.kind]}>
					<KindIcon
						kind={shown.kind}
						x={area.posXCm + pad}
						y={area.posYCm + pad}
						size={iconSize}
						class=""
					/>
				</g>
				{#if area.depthCm / cmPerPx >= 36}
					<text
						x={area.posXCm + pad}
						y={area.posYCm + pad + iconSize + fontSize * 0.95}
						class="fill-stone-900 font-medium"
						font-size={fontSize}>{fitLabel(shown.label, area.widthCm - 2 * pad, fontSize)}</text
					>
				{/if}
				<text
					x={area.posXCm + area.widthCm - pad}
					y={area.posYCm + area.depthCm - pad}
					text-anchor="end"
					class="fill-stone-600 tabular-nums"
					font-size={fontSize * 0.9}>{pieceCount(stack)}</text
				>
			{/if}
			{#if count}
				{@const r = fontSize * 0.85}
				<circle
					cx={area.posXCm + area.widthCm}
					cy={area.posYCm}
					{r}
					class="fill-spotlight stroke-white"
					stroke-width="1.5"
					vector-effect="non-scaling-stroke"
				/>
				<text
					x={area.posXCm + area.widthCm}
					y={area.posYCm}
					text-anchor="middle"
					dominant-baseline="central"
					class="fill-spotlight-ink font-bold"
					font-size={fontSize * 0.85}>{count}</text
				>
			{:else if stack.length > 1}
				{@const r = fontSize * 0.8}
				<circle
					cx={area.posXCm + area.widthCm}
					cy={area.posYCm}
					{r}
					class="fill-stone-800 stroke-white"
					stroke-width="1.5"
					vector-effect="non-scaling-stroke"
				/>
				<text
					x={area.posXCm + area.widthCm}
					y={area.posYCm}
					text-anchor="middle"
					dominant-baseline="central"
					class="fill-white font-bold"
					font-size={fontSize * 0.8}>{stack.length}</text
				>
			{/if}
		</g>
	{/each}

	<!-- While dragging: the edges and centres lined up with other units. -->
	{#each drag?.guides ?? [] as guide (`${guide.axis}${guide.at}`)}
		<line
			x1={guide.axis === 'x' ? guide.at : guide.from}
			y1={guide.axis === 'x' ? guide.from : guide.at}
			x2={guide.axis === 'x' ? guide.at : guide.to}
			y2={guide.axis === 'x' ? guide.to : guide.at}
			class="pointer-events-none stroke-fuchsia-600"
			stroke-width="1.5"
			stroke-dasharray="5 4"
			vector-effect="non-scaling-stroke"
		/>
	{/each}
</svg>
