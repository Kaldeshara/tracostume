<script lang="ts">
	import { onMount } from 'svelte';
	import type { DoorSide } from '../../generated/prisma/enums';
	import { m } from '#lib/paraglide/messages.js';
	import { kindLabel } from '#lib/format.ts';
	import { wallUnits, type ContainerSize, type Wall } from '#lib/map.ts';
	import { PanZoom } from '#lib/pan-zoom.svelte.ts';
	import KindIcon from './KindIcon.svelte';
	import { fitLabel, KIND_STYLE, type MapUnit } from './PlanView.svelte';

	// One wall seen from inside the container: units standing against it, floor at the bottom.
	let {
		wall,
		container,
		doorSide,
		units,
		highlighted = {},
		matches = null,
		selectedId = null,
		label,
		assumedWidthPx = 360,
		onselect
	}: {
		wall: Wall;
		container: ContainerSize;
		doorSide: DoorSide;
		units: MapUnit[];
		highlighted?: Record<string, number>;
		matches?: Set<string> | null;
		selectedId?: string | null;
		/** Accessible name of the drawing. */
		label: string;
		/** Width used for text sizes until the drawing is measured (printing). */
		assumedWidthPx?: number;
		onselect: (unit: MapUnit | null) => void;
	} = $props();

	const view = $derived(wallUnits(wall, units, container));
	const margin = $derived(Math.max(view.length, view.height) * 0.06);
	const bounds = $derived({
		x: -margin,
		y: -margin,
		width: view.length + 2 * margin,
		height: view.height + 2 * margin
	});

	// svelte-ignore state_referenced_locally
	const pz = new PanZoom(bounds);
	$effect(() => pz.setBounds(bounds));

	let svg: SVGSVGElement | undefined = $state();
	let pixelWidth = $state(0);
	let pixelHeight = $state(0);
	const cmPerPx = $derived(
		pixelWidth && pixelHeight
			? Math.max(pz.view.width / pixelWidth, pz.view.height / pixelHeight)
			: bounds.width / assumedWidthPx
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

	let tap: { pointerId: number; x: number; y: number; id: string | null; moved: boolean } | null =
		null;
	let pointers = 0;

	function onpointerdown(event: PointerEvent) {
		if (!svg || (event.pointerType === 'mouse' && event.button !== 0)) return;
		svg.setPointerCapture(event.pointerId);
		pz.pointerDown(svg, event);
		pointers++;
		const id =
			(event.target as Element | null)?.closest?.('[data-unit]')?.getAttribute('data-unit') ?? null;
		tap =
			pointers === 1
				? { pointerId: event.pointerId, x: event.clientX, y: event.clientY, id, moved: false }
				: null;
	}
	function onpointermove(event: PointerEvent) {
		if (!svg) return;
		if (tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 6) tap.moved = true;
		if (!tap || tap.moved) pz.pointerMove(svg, event);
	}
	function onpointerup(event: PointerEvent) {
		pz.pointerUp(event);
		pointers = Math.max(0, pointers - 1);
		if (tap && tap.pointerId === event.pointerId && !tap.moved && event.type === 'pointerup') {
			onselect(tap.id ? (units.find((unit) => unit.id === tap!.id) ?? null) : null);
		}
		if (pointers === 0) tap = null;
	}

	const isDimmed = (unit: MapUnit) => {
		const searching = matches !== null;
		const highlighting = Object.keys(highlighted).length > 0;
		if (!searching && !highlighting) return false;
		return !((searching && matches!.has(unit.id)) || (highlighted[unit.id] ?? 0) > 0);
	};
	const floorY = $derived(view.height);
	// The door on this wall, drawn as an opening on the floor line.
	const door = $derived.by(() => {
		if (doorSide !== wall) return null;
		const width = Math.min(view.length, 120);
		return { x: (view.length - width) / 2, width, height: Math.min(view.height, 180) };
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
</script>

<svg
	bind:this={svg}
	viewBox="{pz.view.x} {pz.view.y} {pz.view.width} {pz.view.height}"
	preserveAspectRatio="xMidYMid meet"
	class="absolute inset-0 h-full w-full touch-none select-none"
	role="group"
	aria-label={label}
	{onpointerdown}
	{onpointermove}
	{onpointerup}
	onpointercancel={onpointerup}
>
	<rect
		x="0"
		y="0"
		width={view.length}
		height={view.height}
		class="fill-white stroke-stone-400"
		stroke-width="2"
		vector-effect="non-scaling-stroke"
	/>
	{#if door}
		<rect
			x={door.x}
			y={floorY - door.height}
			width={door.width}
			height={door.height}
			class="fill-amber-50 stroke-amber-500"
			stroke-width="2"
			stroke-dasharray="6 4"
			vector-effect="non-scaling-stroke"
		/>
		<text
			x={door.x + door.width / 2}
			y={floorY - door.height / 2}
			text-anchor="middle"
			dominant-baseline="middle"
			class="fill-amber-700 font-semibold"
			font-size={fontSize}>{m.map_door()}</text
		>
	{/if}
	<line
		x1={-margin}
		y1={floorY}
		x2={view.length + margin}
		y2={floorY}
		class="stroke-stone-500"
		stroke-width="2"
		vector-effect="non-scaling-stroke"
	/>

	{#if !view.units.length}
		<text
			x={view.length / 2}
			y={view.height / 2}
			text-anchor="middle"
			class="fill-stone-500"
			font-size={fontSize}>{m.map_wall_empty()}</text
		>
	{/if}

	{#each view.units as entry (entry.unit.id)}
		{@const unit = entry.unit}
		{@const y = floorY - entry.bottom - entry.height}
		{@const count = highlighted[unit.id] ?? 0}
		{@const selected = unit.id === selectedId}
		{@const hitW = Math.max(entry.width, minHit)}
		{@const hitH = Math.max(entry.height, minHit)}
		<g
			data-unit={unit.id}
			role="button"
			tabindex="0"
			aria-label="{unit.label}, {kindLabel(unit.kind)}, {m.box_item_count({
				count: unit.itemCount
			})}"
			aria-pressed={selected}
			class="cursor-pointer outline-none {isDimmed(unit) && !selected ? 'opacity-35' : ''}"
			onkeydown={(event) => {
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault();
					onselect(unit);
				}
			}}
		>
			<rect
				x={entry.left + entry.width / 2 - hitW / 2}
				y={y + entry.height / 2 - hitH / 2}
				width={hitW}
				height={hitH}
				fill="transparent"
			/>
			<rect
				x={entry.left}
				{y}
				width={entry.width}
				height={entry.height}
				rx="2"
				class={KIND_STYLE[unit.kind]}
				stroke-width="1"
				vector-effect="non-scaling-stroke"
			/>
			{#if count || selected}
				<rect
					x={entry.left}
					{y}
					width={entry.width}
					height={entry.height}
					rx="2"
					fill="none"
					class={count ? 'stroke-spotlight' : 'stroke-stone-900'}
					stroke-width={count ? 4 : 2.5}
					vector-effect="non-scaling-stroke"
				/>
			{/if}
			{#if entry.width / cmPerPx >= 30 && entry.height / cmPerPx >= 18}
				{@const pad = fontSize * 0.3}
				{@const iconSize = Math.min(fontSize * 1.2, entry.height - 2 * pad)}
				<g class={KIND_STYLE[unit.kind]}>
					<KindIcon kind={unit.kind} x={entry.left + pad} y={y + pad} size={iconSize} class="" />
				</g>
				<text
					x={entry.left + pad * 2 + iconSize}
					y={y + pad + iconSize * 0.8}
					class="fill-stone-900 font-medium"
					font-size={fontSize}
					>{fitLabel(unit.label, entry.width - iconSize - 3 * pad, fontSize)}</text
				>
			{/if}
			{#if count}
				{@const r = fontSize * 0.85}
				<circle
					cx={entry.left + entry.width}
					cy={y}
					{r}
					class="fill-spotlight stroke-white"
					stroke-width="1.5"
					vector-effect="non-scaling-stroke"
				/>
				<text
					x={entry.left + entry.width}
					{y}
					text-anchor="middle"
					dominant-baseline="central"
					class="fill-spotlight-ink font-bold"
					font-size={fontSize * 0.85}>{count}</text
				>
			{/if}
		</g>
	{/each}
</svg>
