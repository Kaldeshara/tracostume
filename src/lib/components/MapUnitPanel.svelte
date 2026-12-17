<script lang="ts" module>
	import type { BoxKind } from '../../generated/prisma/enums';

	/** What the panel asks the map page to do; every change is checked and saved by the page. */
	export type PanelActions = {
		selectUnit: (id: string, whole?: boolean) => void;
		moveBy: (dx: number, dy: number) => void;
		turn: () => void;
		setSize: (key: 'widthCm' | 'depthCm' | 'heightCm', value: number) => void;
		putOn: (stackKey: string) => void;
		toFloor: () => void;
		shift: (direction: 1 | -1) => void;
		unplace: () => void;
		setLabel: (label: string) => void;
		setKind: (kind: BoxKind) => void;
		remove: () => void;
	};
</script>

<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { kindLabel } from '#lib/format.ts';
	import { BOX_KINDS, isSimpleStack } from '#lib/map.ts';
	import KindIcon from './KindIcon.svelte';
	import type { MapUnit } from './PlanView.svelte';

	// The selected stack (its units, top to bottom) or the selected unit, with the keepers'
	// layout controls. Everything here is also reachable without dragging (FR-023).
	let {
		stack,
		unit,
		whole,
		highlighted,
		editable,
		removable,
		busy,
		targets,
		actions,
		idPrefix
	}: {
		/** Units of the selected stack, bottom to top. */
		stack: MapUnit[];
		/** The selected unit (the top one when the whole stack is selected). */
		unit: MapUnit;
		/** The whole stack is selected (moves apply to all its units). */
		whole: boolean;
		highlighted: Record<string, number>;
		editable: boolean;
		removable: boolean;
		busy: boolean;
		/** Other stacks a unit can be put on: key and the label of their top unit. */
		targets: { key: string; label: string }[];
		actions: PanelActions;
		/** Keeps form ids unique when the panel is rendered twice (sheet and side panel). */
		idPrefix: string;
	} = $props();

	let fine = $state(false);
	let putOnKey = $state('');
	const step = $derived(fine ? 1 : 10);
	const level = $derived(stack.findIndex((other) => other.id === unit.id) + 1);
	const showStack = $derived(stack.length > 1 && whole);
	const canReorder = $derived(stack.length > 1 && isSimpleStack(stack));
	const sizeFields = [
		['widthCm', m.field_width],
		['depthCm', m.field_depth],
		['heightCm', m.field_height]
	] as const;

	function onarrowkey(event: KeyboardEvent) {
		if (!editable || (event.target as HTMLElement).closest('input, select, textarea')) return;
		const moves: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step]
		};
		const move = moves[event.key];
		if (!move) return;
		event.preventDefault();
		actions.moveBy(...move);
	}
</script>

{#snippet chevron(rotate: number)}
	<svg
		viewBox="0 0 24 24"
		class="h-5 w-5"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
		style="transform: rotate({rotate}deg)"><path d="m6 15 6-6 6 6" /></svg
	>
{/snippet}

{#snippet arrows()}
	<div class="flex items-center gap-3">
		<div class="grid grid-cols-3 gap-1" role="group" aria-label={m.map_move()}>
			<span></span>
			<button
				type="button"
				class="btn h-11 w-11 px-0"
				aria-label={m.map_move_back()}
				disabled={busy}
				onclick={() => actions.moveBy(0, -step)}>{@render chevron(0)}</button
			>
			<span></span>
			<button
				type="button"
				class="btn h-11 w-11 px-0"
				aria-label={m.map_move_left()}
				disabled={busy}
				onclick={() => actions.moveBy(-step, 0)}>{@render chevron(-90)}</button
			>
			<span></span>
			<button
				type="button"
				class="btn h-11 w-11 px-0"
				aria-label={m.map_move_right()}
				disabled={busy}
				onclick={() => actions.moveBy(step, 0)}>{@render chevron(90)}</button
			>
			<span></span>
			<button
				type="button"
				class="btn h-11 w-11 px-0"
				aria-label={m.map_move_front()}
				disabled={busy}
				onclick={() => actions.moveBy(0, step)}>{@render chevron(180)}</button
			>
			<span></span>
		</div>
		<label class="flex items-center gap-2 text-sm text-stone-700">
			<input type="checkbox" class="h-4 w-4 rounded border-stone-300" bind:checked={fine} />
			{m.map_fine()}
		</label>
	</div>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex flex-col gap-3" onkeydown={onarrowkey}>
	{#if showStack}
		<div>
			<h2 class="text-base">{m.map_stack_units({ count: stack.length })}</h2>
			<p class="text-sm text-stone-500">{m.map_stack_help()}</p>
		</div>
		<ul class="divide-y divide-stone-100">
			{#each [...stack].reverse() as other (other.id)}
				<li>
					<button
						type="button"
						class="flex min-h-11 w-full items-center gap-2 py-2 text-left"
						onclick={() => actions.selectUnit(other.id)}
					>
						<KindIcon kind={other.kind} class="h-5 w-5 shrink-0 text-stone-500" />
						<span class="min-w-0 flex-1 truncate font-medium">{other.label}</span>
						{#if highlighted[other.id]}
							<span class="chip bg-spotlight text-spotlight-ink">{highlighted[other.id]}</span>
						{/if}
						<span class="text-sm text-stone-500 tabular-nums">
							{m.box_item_count({ count: other.itemCount })}
						</span>
					</button>
				</li>
			{/each}
		</ul>
		{#if editable}{@render arrows()}{/if}
	{:else}
		<div class="flex items-start gap-2">
			<KindIcon kind={unit.kind} class="h-7 w-7 shrink-0 text-stone-500" />
			<div class="min-w-0 flex-1">
				<div class="font-mono text-xs text-stone-500">{unit.code} · {kindLabel(unit.kind)}</div>
				{#if editable}
					<input
						class="input mt-1 font-semibold"
						value={unit.label}
						aria-label={m.field_label()}
						onchange={(event) => {
							const value = event.currentTarget.value.trim();
							if (value && value !== unit.label) actions.setLabel(value);
						}}
					/>
				{:else}
					<h2 class="truncate text-base">{unit.label}</h2>
				{/if}
				{#if unit.shelf}<p class="text-sm text-stone-500">{unit.shelf}</p>{/if}
				<p class="text-sm text-stone-500">
					{m.box_item_count({ count: unit.itemCount })}
					{#if stack.length > 1}
						· {m.map_stack_position({ position: level, count: stack.length })}
					{/if}
				</p>
			</div>
		</div>
		{#if highlighted[unit.id]}
			<p class="text-sm font-medium text-stone-900">
				{m.map_selected_items_here({ count: highlighted[unit.id] })}
			</p>
		{/if}
		<div class="flex flex-wrap gap-2">
			<a class="btn btn-primary" href="/boxes/{unit.id}">{m.map_open_box()}</a>
			{#if stack.length > 1}
				<button type="button" class="btn" onclick={() => actions.selectUnit(unit.id, true)}>
					{m.map_whole_stack()}
				</button>
			{/if}
		</div>

		{#if editable}
			{@render arrows()}
			<div class="flex flex-wrap gap-2">
				<button type="button" class="btn" disabled={busy} onclick={actions.turn}>
					{m.map_turn()}
				</button>
				{#if unit.posZCm > 0}
					<button type="button" class="btn" disabled={busy} onclick={actions.toFloor}>
						{m.map_to_floor()}
					</button>
				{/if}
				{#if canReorder}
					<button
						type="button"
						class="btn"
						disabled={busy || level === stack.length}
						onclick={() => actions.shift(1)}>{m.map_stack_up()}</button
					>
					<button
						type="button"
						class="btn"
						disabled={busy || level === 1}
						onclick={() => actions.shift(-1)}>{m.map_stack_down()}</button
					>
				{/if}
			</div>

			{#if targets.length}
				<div class="flex items-end gap-2">
					<div class="min-w-0 flex-1">
						<label class="label text-xs" for="{idPrefix}-put-on">{m.map_put_on()}</label>
						<select class="input" id="{idPrefix}-put-on" bind:value={putOnKey}>
							<option value="">–</option>
							{#each targets as target (target.key)}
								<option value={target.key}>{target.label}</option>
							{/each}
						</select>
					</div>
					<button
						type="button"
						class="btn"
						disabled={busy || !putOnKey}
						onclick={() => {
							actions.putOn(putOnKey);
							putOnKey = '';
						}}>{m.map_put_on_top()}</button
					>
				</div>
			{/if}

			<fieldset>
				<legend class="label text-xs">{m.map_size()}</legend>
				<div class="grid grid-cols-3 gap-2">
					{#each sizeFields as [key, label] (key)}
						<div>
							<label class="text-xs text-stone-500" for="{idPrefix}-{key}">{label()}</label>
							<input
								class="input"
								id="{idPrefix}-{key}"
								type="number"
								min="1"
								max="100000"
								inputmode="numeric"
								value={unit[key]}
								onchange={(event) => {
									const value = Math.round(Number(event.currentTarget.value));
									if (Number.isFinite(value) && value >= 1 && value !== unit[key])
										actions.setSize(key, value);
									else event.currentTarget.value = String(unit[key]);
								}}
							/>
						</div>
					{/each}
				</div>
			</fieldset>

			<div>
				<label class="label text-xs" for="{idPrefix}-kind">{m.field_kind()}</label>
				<select
					class="input"
					id="{idPrefix}-kind"
					value={unit.kind}
					onchange={(event) => actions.setKind(event.currentTarget.value as BoxKind)}
				>
					{#each BOX_KINDS as kind (kind)}
						<option value={kind}>{kindLabel(kind)}</option>
					{/each}
				</select>
			</div>

			<div class="flex flex-wrap gap-2 border-t border-stone-100 pt-3">
				<button type="button" class="btn" disabled={busy} onclick={actions.unplace}>
					{m.map_unplace()}
				</button>
				{#if removable}
					<button type="button" class="btn btn-danger" disabled={busy} onclick={actions.remove}>
						{m.map_delete_unit()}
					</button>
				{/if}
			</div>
		{/if}
	{/if}
</div>
