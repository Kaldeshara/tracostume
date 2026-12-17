<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { m } from '#lib/paraglide/messages.js';
	import type { BoxKind, DoorSide } from '../../generated/prisma/enums';
	import { doorSideLabel, kindLabel } from '#lib/format.ts';
	import {
		BOX_KINDS,
		DOOR_SIDES,
		freeFloorSpot,
		freeStackSpot,
		isSimpleStack,
		KIND_DEFAULTS,
		placementProblem,
		quarterTurn,
		resolveUnit,
		restack,
		restLevels,
		stacksOf,
		storageWalls,
		type Placed,
		type Problem,
		type Wall
	} from '#lib/map.ts';
	import { MapEdits, type Geometry, type SaveResult } from '#lib/map-edits.svelte.ts';
	import KindIcon from '#lib/components/KindIcon.svelte';
	import NavIcon from '#lib/components/NavIcon.svelte';
	import FilterSheet from '#lib/components/FilterSheet.svelte';
	import PlanView, { type MapUnit } from '#lib/components/PlanView.svelte';
	import WallView from '#lib/components/WallView.svelte';
	import ContainerMap from '#lib/components/ContainerMap.svelte';
	import MapUnitPanel, { type PanelActions } from '#lib/components/MapUnitPanel.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Box = (typeof data.boxes)[number];
	type View = 'plan' | '3d' | Wall;

	// Local copies: changes show at once and are saved in the background (reverted on refusal).
	// svelte-ignore state_referenced_locally
	let boxes = $state<Box[]>(structuredClone(data.boxes));
	// svelte-ignore state_referenced_locally
	let container = $state(structuredClone(data.container));
	// svelte-ignore state_referenced_locally
	let measured = $state(data.measured);
	$effect(() => {
		// Reloaded data (another keeper's change, container settings): start again from it.
		boxes = structuredClone(data.boxes);
		container = structuredClone(data.container);
		measured = data.measured;
	});

	// The plan first (the default), the walls but the door's (nothing stands against it), then 3D.
	const walls = $derived(storageWalls(container.doorSide));
	const views = $derived<View[]>(['plan', ...walls, '3d']);
	const initialView = page.url.searchParams.get('view')?.toUpperCase();
	// svelte-ignore state_referenced_locally
	let view = $state<View>(
		initialView === '3D'
			? '3d'
			: initialView && (storageWalls(data.container.doorSide) as string[]).includes(initialView)
				? (initialView as Wall)
				: 'plan'
	);
	// Back to the plan when the door is moved onto the wall being shown.
	$effect(() => {
		if (view !== 'plan' && view !== '3d' && !walls.includes(view)) view = 'plan';
	});
	let query = $state(page.url.searchParams.get('q') ?? '');
	// svelte-ignore state_referenced_locally
	let selectedId = $state<string | null>(data.initialBoxId);
	let whole = $state(false);
	let message = $state<{ tone: 'error' | 'info'; text: string } | null>(null);
	let pendingTop = $state<{ before: Geometry[]; after: Geometry[]; label: string } | null>(null);
	let editingContainer = $state(false);
	let adding = $state(false);
	let sheetOpen = $state(false);
	let planView: PlanView | undefined = $state();
	let wallView: WallView | undefined = $state();

	const edits = new MapEdits();
	const desktop = new MediaQuery('min-width: 1024px', false);

	const placed = $derived(
		boxes
			.map((box) => resolveUnit(box))
			.filter((unit): unit is NonNullable<typeof unit> => unit != null) as MapUnit[]
	);
	const unplaced = $derived(boxes.filter((box) => box.posXCm == null || box.posYCm == null));
	const stacks = $derived(stacksOf(placed));
	const warnings = $derived(
		new Set(
			placed
				.filter((unit) => {
					const problem = placementProblem(unit, placed, container);
					return problem === 'OUT_OF_BOUNDS' || problem === 'OVERLAP' || problem === 'BLOCKS_DOOR';
				})
				.map((unit) => unit.id)
		)
	);
	const normalize = (text: string) =>
		text
			.normalize('NFD')
			.replace(/\p{Diacritic}/gu, '')
			.toLocaleLowerCase('fr');
	const matches = $derived.by(() => {
		const needle = normalize(query.trim());
		if (!needle) return null;
		return new Set(
			boxes
				.filter((box) => normalize(`${box.label} ${box.code}`).includes(needle))
				.map((box) => box.id)
		);
	});
	const seen = $derived(Object.fromEntries(boxes.map((box) => [box.id, box.updatedAt])));
	const selectedUnit = $derived(placed.find((unit) => unit.id === selectedId) ?? null);
	const selectedUnplaced = $derived(unplaced.find((box) => box.id === selectedId) ?? null);
	const selectedStack = $derived(
		selectedUnit ? (stacks.find((stack) => stack.some((u) => u.id === selectedUnit.id)) ?? []) : []
	);
	const highlightedBoxes = $derived(
		boxes
			.filter((box) => data.highlighted[box.id])
			.map((box) => ({ box, count: data.highlighted[box.id] }))
	);
	const targets = $derived(
		stacks
			.filter((stack) => !stack.some((unit) => unit.id === selectedId))
			.map((stack) => stack[stack.length - 1])
			.filter((top) => top.kind !== 'RACK')
			.map((top) => ({ key: top.id, label: top.label }))
			.sort((a, b) => a.label.localeCompare(b.label, 'fr', { numeric: true }))
	);

	const wallName = (wall: Wall) =>
		wall === container.doorSide
			? m.map_wall_door()
			: {
					BACK: m.map_wall_back,
					LEFT: m.map_wall_left,
					RIGHT: m.map_wall_right,
					FRONT: m.map_wall_front
				}[wall]();
	const viewName = (value: View) =>
		value === 'plan' ? m.map_view_plan() : value === '3d' ? m.map_view_3d() : wallName(value);

	// Keep the view and the search in the address, so they survive a reload and can be shared.
	let mounted = $state(false);
	onMount(() => (mounted = true));
	$effect(() => {
		if (!mounted) return;
		const wantedView = view === 'plan' ? null : view.toLowerCase();
		const wantedQuery = query.trim() || null;
		const current = untrack(() => page.url);
		// Compare the values, not the whole address: rewriting it re-encodes other parameters.
		if (
			current.searchParams.get('view') === wantedView &&
			current.searchParams.get('q') === wantedQuery
		)
			return;
		const url = new URL(current.href);
		if (wantedView) url.searchParams.set('view', wantedView);
		else url.searchParams.delete('view');
		if (wantedQuery) url.searchParams.set('q', wantedQuery);
		else url.searchParams.delete('q');
		replaceState(
			url,
			untrack(() => page.state)
		);
	});

	$effect(() => {
		if (!desktop.current && selectedId) sheetOpen = true;
	});
	$effect(() => {
		if (!sheetOpen && !desktop.current) {
			selectedId = null;
			whole = false;
		}
	});

	const problemText = (problem: string) =>
		(
			({
				OUT_OF_BOUNDS: m.map_problem_out_of_bounds,
				OVERLAP: m.map_problem_overlap,
				NOT_SUPPORTED: m.map_problem_not_supported,
				RACK_STACKED: m.map_problem_rack_stacked,
				BLOCKS_DOOR: m.map_problem_blocks_door,
				FULL: m.map_problem_full,
				FORBIDDEN: m.map_problem_forbidden,
				UNITS_ABOVE: m.map_problem_units_above
			}) as Record<string, () => string>
		)[problem]?.() ?? m.map_save_error();

	function show(tone: 'error' | 'info', text: string) {
		message = { tone, text };
	}

	const geometryOf = (unit: Placed): Geometry => ({
		id: unit.id,
		posXCm: unit.posXCm,
		posYCm: unit.posYCm,
		posZCm: unit.posZCm,
		widthCm: unit.widthCm,
		depthCm: unit.depthCm,
		heightCm: unit.heightCm
	});

	function applyLocal(units: (Geometry & { updatedAt?: string })[]) {
		for (const unit of units) {
			const box = boxes.find((other) => other.id === unit.id);
			if (box) Object.assign(box, unit);
		}
	}

	/** First problem among the changed units once applied to the layout, checked before saving. */
	function checkLocally(after: Geometry[]): Problem | null {
		const changed = new Map(after.map((unit) => [unit.id, unit]));
		const layout: Placed[] = placed.map((unit) => ({ ...unit, ...changed.get(unit.id) }));
		for (const unit of after) {
			if (!placed.some((other) => other.id === unit.id)) {
				const box = boxes.find((other) => other.id === unit.id);
				if (box) layout.push({ ...unit, kind: box.kind });
			}
		}
		for (const id of changed.keys()) {
			const unit = layout.find((other) => other.id === id)!;
			const problem = placementProblem(unit, layout, container);
			if (problem) return problem;
		}
		return null;
	}

	/** Checks, applies at once, saves; reverts and explains on refusal. */
	async function commit(
		before: Geometry[],
		after: Geometry[],
		options: { undoable?: boolean } = {}
	): Promise<boolean> {
		message = null;
		pendingTop = null;
		const problem = checkLocally(after);
		if (problem) {
			show('error', problemText(problem));
			return false;
		}
		applyLocal(after);
		const result: SaveResult = await edits.save(before, after, seen, options);
		if (!result.ok) {
			applyLocal(before);
			show('error', problemText(result.problem));
			return false;
		}
		applyLocal(result.boxes);
		return true;
	}

	/** Units resting on `unit` in a simple stack, which must follow when it changes height. */
	function restackAfter(stack: MapUnit[], order: MapUnit[]): Geometry[] {
		const levels = restack(order, container);
		return order
			.map((unit) => ({
				...geometryOf(unit),
				posZCm: levels.find((l) => l.id === unit.id)!.posZCm
			}))
			.filter((unit) => stack.find((other) => other.id === unit.id)?.posZCm !== unit.posZCm);
	}

	function ondrop(stack: MapUnit[], dx: number, dy: number) {
		const ids = new Set(stack.map((unit) => unit.id));
		const others = placed.filter((unit) => !ids.has(unit.id));
		const base = stack[0];
		const moved = { ...base, posXCm: base.posXCm + dx, posYCm: base.posYCm + dy };
		const levels = restLevels(moved, others);
		const nearest = levels.reduce((best, level) =>
			Math.abs(level - base.posZCm) < Math.abs(best - base.posZCm) ? level : best
		);
		const attempt = (level: number) =>
			stack.map((unit) => ({
				...geometryOf(unit),
				posXCm: unit.posXCm + dx,
				posYCm: unit.posYCm + dy,
				posZCm: unit.posZCm + level - base.posZCm
			}));
		const before = stack.map(geometryOf);
		const first = attempt(nearest);
		const firstProblem = checkLocally(first);
		if (!firstProblem) {
			commit(before, first);
			return;
		}
		// Dropped onto other units: offer to put the stack on top of them.
		for (const level of [...levels].sort((a, b) => b - a)) {
			if (level === nearest) continue;
			const after = attempt(level);
			if (!checkLocally(after)) {
				const under = others.find(
					(unit) =>
						unit.posZCm + unit.heightCm === level &&
						unit.posXCm < moved.posXCm + moved.widthCm &&
						moved.posXCm < unit.posXCm + unit.widthCm &&
						unit.posYCm < moved.posYCm + moved.depthCm &&
						moved.posYCm < unit.posYCm + unit.depthCm
				);
				pendingTop = { before, after, label: under?.label ?? '' };
				message = null;
				return;
			}
		}
		show('error', problemText(firstProblem));
	}

	/** A unit dragged on the 3D floor: its whole stack moves, with the same rules as the plan. */
	function moveIn3d(id: string, position: { posXCm: number; posYCm: number }) {
		const unit = placed.find((other) => other.id === id);
		const stack = stacks.find((other) => other.some((member) => member.id === id));
		if (!unit || !stack) return;
		whole = stack.length > 1;
		ondrop(stack, position.posXCm - unit.posXCm, position.posYCm - unit.posYCm);
	}

	function select(stack: MapUnit[] | null) {
		if (!stack) {
			selectedId = null;
			whole = false;
			return;
		}
		const top = stack[stack.length - 1];
		selectedId = top.id;
		whole = stack.length > 1;
	}

	const actions: PanelActions = {
		selectUnit(id, wholeStack = false) {
			selectedId = id;
			whole = wholeStack;
		},
		turn() {
			if (!selectedUnit) return;
			commit(
				[geometryOf(selectedUnit)],
				[{ ...geometryOf(selectedUnit), ...quarterTurn(selectedUnit, container) }]
			);
		},
		setSize(key, value) {
			const unit = selectedUnit;
			if (!unit) return;
			const changed = { ...unit, [key]: value };
			let after: Geometry[] = [geometryOf(changed)];
			// A new height moves the units resting on it in a simple stack.
			if (key === 'heightCm' && selectedStack.length > 1 && isSimpleStack(selectedStack)) {
				const order = selectedStack.map((other) => (other.id === unit.id ? changed : other));
				try {
					after = [
						geometryOf(changed),
						...restackAfter(selectedStack, order).filter((g) => g.id !== unit.id)
					];
				} catch (error) {
					show('error', problemText((error as Error).message));
					return;
				}
			}
			commit(
				after.map((g) => geometryOf(placed.find((other) => other.id === g.id)!)),
				after
			);
		},
		putOn(key) {
			const unit = selectedUnit;
			const target = placed.find((other) => other.id === key);
			if (!unit || !target) return;
			if (unitsAbove(unit)) return show('error', problemText('UNITS_ABOVE'));
			commit(
				[geometryOf(unit)],
				[
					{
						...geometryOf(unit),
						posXCm: Math.min(target.posXCm, container.widthCm - unit.widthCm),
						posYCm: Math.min(target.posYCm, container.depthCm - unit.depthCm),
						posZCm: target.posZCm + target.heightCm
					}
				]
			);
		},
		toFloor() {
			const unit = selectedUnit;
			if (!unit) return;
			if (unitsAbove(unit)) return show('error', problemText('UNITS_ABOVE'));
			const spot = freeFloorSpot(unit, placed, container);
			commit([geometryOf(unit)], [{ ...geometryOf(unit), ...spot, posZCm: 0 }]);
		},
		shift(direction) {
			const unit = selectedUnit;
			if (!unit || !isSimpleStack(selectedStack)) return;
			const order = [...selectedStack];
			const index = order.findIndex((other) => other.id === unit.id);
			const target = index + direction;
			if (target < 0 || target >= order.length) return;
			[order[index], order[target]] = [order[target], order[index]];
			try {
				const after = restackAfter(selectedStack, order);
				commit(
					after.map((g) => geometryOf(placed.find((other) => other.id === g.id)!)),
					after
				);
			} catch (error) {
				show('error', problemText((error as Error).message));
			}
		},
		async unplace() {
			const unit = selectedUnit;
			if (!unit) return;
			if (unitsAbove(unit)) return show('error', problemText('UNITS_ABOVE'));
			const response = await putBox(unit.id, { unplace: true });
			if (!response) return;
			const box = boxes.find((other) => other.id === unit.id)!;
			Object.assign(box, {
				posXCm: null,
				posYCm: null,
				posZCm: null,
				updatedAt: response.updatedAt
			});
			edits.last = null;
		},
		async setLabel(label) {
			const unit = selectedUnit ?? selectedUnplaced;
			if (!unit) return;
			const response = await putBox(unit.id, { label });
			if (response)
				Object.assign(
					boxes.find((other) => other.id === unit.id)!,
					{ label, updatedAt: response.updatedAt }
				);
		},
		async setKind(kind) {
			const unit = selectedUnit;
			if (!unit) return;
			if (kind === 'RACK' && unit.posZCm > 0) return show('error', problemText('RACK_STACKED'));
			// Sizes that were the old kind's defaults follow the new kind (checked like any change).
			const old = KIND_DEFAULTS[unit.kind];
			const usedDefaults =
				unit.widthCm === old.widthCm &&
				unit.depthCm === old.depthCm &&
				unit.heightCm === old.heightCm;
			const sizes = usedDefaults ? KIND_DEFAULTS[kind] : unit;
			const ok = await commit(
				[geometryOf(unit)],
				[
					{
						...geometryOf(unit),
						widthCm: sizes.widthCm,
						depthCm: sizes.depthCm,
						heightCm: sizes.heightCm
					}
				]
			);
			if (!ok) return;
			const response = await putBox(unit.id, { kind });
			if (response)
				Object.assign(
					boxes.find((other) => other.id === unit.id)!,
					{ kind, updatedAt: response.updatedAt }
				);
		},
		async remove() {
			const unit = selectedUnit ?? selectedUnplaced;
			if (!unit) return;
			if (selectedUnit && unitsAbove(selectedUnit))
				return show('error', problemText('UNITS_ABOVE'));
			if (!confirm(m.map_delete_confirm())) return;
			try {
				const response = await fetch(`/map/boxes/${unit.id}`, { method: 'DELETE' });
				if (response.status === 409) {
					const body = await response.json().catch(() => ({ count: 0 }));
					return show('error', m.map_delete_not_empty_count({ count: body.count ?? 0 }));
				}
				if (!response.ok) return show('error', m.map_save_error());
			} catch {
				return show('error', m.map_save_error());
			}
			boxes = boxes.filter((other) => other.id !== unit.id);
			selectedId = null;
			edits.last = null;
		}
	};

	function unitsAbove(unit: MapUnit) {
		return placed.some(
			(other) =>
				other.id !== unit.id &&
				other.posZCm >= unit.posZCm + unit.heightCm &&
				other.posXCm < unit.posXCm + unit.widthCm &&
				unit.posXCm < other.posXCm + other.widthCm &&
				other.posYCm < unit.posYCm + unit.depthCm &&
				unit.posYCm < other.posYCm + other.depthCm
		);
	}

	async function putBox(id: string, body: Record<string, unknown>) {
		message = null;
		try {
			const response = await fetch(`/map/boxes/${id}`, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body)
			});
			if (!response.ok) {
				show('error', response.status === 403 ? problemText('FORBIDDEN') : m.map_save_error());
				return null;
			}
			return (await response.json()) as { updatedAt: string };
		} catch {
			show('error', m.map_save_error());
			return null;
		}
	}

	async function place(box: Box) {
		const draft = { id: box.id, kind: box.kind, ...sizesOf(box) };
		let spot: { posXCm: number; posYCm: number; posZCm: number } | null = {
			...freeFloorSpot(draft, placed, container),
			posZCm: 0
		};
		if (placementProblem({ ...draft, ...spot }, placed, container)) {
			spot = freeStackSpot(draft, placed, container);
		}
		if (!spot) return show('error', problemText('FULL'));
		const after = [{ id: box.id, ...sizesOf(box), ...spot }];
		const ok = await commit(after, after, { undoable: false });
		if (ok) {
			selectedId = box.id;
			whole = false;
		}
	}

	const sizesOf = (box: Box) => ({
		widthCm: box.widthCm ?? KIND_DEFAULTS[box.kind].widthCm,
		depthCm: box.depthCm ?? KIND_DEFAULTS[box.kind].depthCm,
		heightCm: box.heightCm ?? KIND_DEFAULTS[box.kind].heightCm
	});

	async function addUnit(kind: BoxKind) {
		message = null;
		adding = false;
		try {
			const response = await fetch('/map/boxes', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ kind })
			});
			if (response.status === 409) {
				const body = await response.json().catch(() => ({}));
				return show('error', problemText(body.problem ?? 'FULL'));
			}
			if (!response.ok) return show('error', m.map_save_error());
			const created = (await response.json()) as Box;
			boxes.push(created);
			selectedId = created.id;
			whole = false;
			edits.last = null;
			show('info', m.map_added({ label: created.label }));
		} catch {
			show('error', m.map_save_error());
		}
	}

	async function undo() {
		const result = await edits.undo((id) => {
			const unit = placed.find((other) => other.id === id);
			return unit ? geometryOf(unit) : undefined;
		}, seen);
		if (!result) return;
		if (result.ok) {
			applyLocal(result.boxes);
			show('info', m.map_undone());
		} else show('error', problemText(result.problem));
	}

	async function saveContainer(event: SubmitEvent) {
		event.preventDefault();
		const form = new FormData(event.currentTarget as HTMLFormElement);
		const next = {
			name: String(form.get('name') ?? '').trim() || container.name,
			widthCm: Math.round(Number(form.get('widthCm'))),
			depthCm: Math.round(Number(form.get('depthCm'))),
			heightCm: Math.round(Number(form.get('heightCm'))),
			doorSide: String(form.get('doorSide')) as DoorSide
		};
		if ([next.widthCm, next.depthCm, next.heightCm].some((v) => !Number.isFinite(v) || v < 50)) {
			return show('error', m.form_invalid());
		}
		try {
			const response = await fetch('/map/container', {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(next)
			});
			if (!response.ok) return show('error', m.map_save_error());
		} catch {
			return show('error', m.map_save_error());
		}
		container = next;
		measured = true;
		editingContainer = false;
	}

	// The 3D view zooms with its own controls (wheel, pinch).
	const zoomTarget = () => (view === 'plan' ? planView : view === '3d' ? undefined : wallView);

	// What a print shows: the current view with the list of units, or every wall on its own page.
	let printing = $state<'view' | 'walls' | null>(null);
	async function printMap(kind: 'view' | 'walls') {
		printing = kind;
		await tick();
		window.print();
		printing = null;
	}
</script>

<svelte:head><title>{m.map_title()}</title></svelte:head>

{#snippet panel(prefix: string)}
	{#if selectedUnit}
		<MapUnitPanel
			stack={selectedStack}
			unit={selectedUnit}
			{whole}
			highlighted={data.highlighted}
			editable={data.editable}
			removable={data.removable}
			busy={edits.saving}
			{targets}
			{actions}
			idPrefix={prefix}
		/>
	{:else if selectedUnplaced}
		<div class="flex flex-col gap-3">
			<div class="flex items-start gap-2">
				<KindIcon kind={selectedUnplaced.kind} class="h-7 w-7 shrink-0 text-stone-500" />
				<div class="min-w-0 flex-1">
					<div class="font-mono text-xs text-stone-500">
						{selectedUnplaced.code} · {kindLabel(selectedUnplaced.kind)}
					</div>
					<h2 class="truncate text-base">{selectedUnplaced.label}</h2>
					<p class="text-sm text-stone-500">
						{m.box_item_count({ count: selectedUnplaced.itemCount })} · {m.map_not_placed_one()}
					</p>
				</div>
			</div>
			<div class="flex flex-wrap gap-2">
				<a class="btn" href="/boxes/{selectedUnplaced.id}">{m.map_open_box()}</a>
				{#if data.editable}
					<button
						type="button"
						class="btn btn-primary"
						disabled={edits.saving}
						onclick={() => place(selectedUnplaced!)}>{m.map_place()}</button
					>
				{/if}
				{#if data.removable}
					<button type="button" class="btn btn-danger" onclick={actions.remove}>
						{m.map_delete_unit()}
					</button>
				{/if}
			</div>
		</div>
	{:else}
		<p class="text-sm text-stone-500">
			{placed.length ? m.map_nothing_selected() : m.map_none_placed()}
		</p>
	{/if}
{/snippet}

<div class="mb-3 flex flex-wrap items-center gap-3">
	<h1 class="flex-1">{m.map_title()}</h1>
	<button type="button" class="btn no-print" onclick={() => printMap('view')}>
		{m.map_print()}
	</button>
	<button type="button" class="btn no-print" onclick={() => printMap('walls')}>
		{m.map_print_walls()}
	</button>
</div>

<div class="no-print mb-3 flex flex-col gap-3">
	<div
		role="radiogroup"
		aria-label={m.map_views()}
		class="segmented w-full overflow-x-auto sm:w-auto sm:self-start"
	>
		{#each views as value (value)}
			<button
				type="button"
				role="radio"
				aria-checked={view === value}
				class="segmented-option whitespace-nowrap"
				onclick={() => (view = value)}>{viewName(value)}</button
			>
		{/each}
	</div>
	<input
		class="input"
		type="search"
		placeholder={m.map_search_placeholder()}
		aria-label={m.map_search_placeholder()}
		bind:value={query}
	/>
	{#if matches}
		<p class="text-sm text-stone-600" role="status">
			{matches.size ? m.map_search_count({ count: matches.size }) : m.map_search_none()}
		</p>
	{/if}
</div>

<div
	class="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_340px]"
	data-printing={printing}
>
	<div class="flex min-w-0 flex-col gap-3">
		<div class="map-frame card relative h-[62vh] min-h-80 overflow-hidden p-0 lg:h-[72vh]">
			{#if view === 'plan'}
				<PlanView
					bind:this={planView}
					{container}
					doorSide={container.doorSide}
					units={placed}
					highlighted={data.highlighted}
					{matches}
					{warnings}
					{selectedId}
					editable={data.editable}
					onselect={select}
					{ondrop}
				/>
			{:else if view === '3d'}
				<ContainerMap
					{container}
					boxes={placed}
					highlighted={data.highlighted}
					bind:selectedId
					editable={data.editable}
					onmove={moveIn3d}
				/>
			{:else}
				{#key view}
					<WallView
						bind:this={wallView}
						wall={view}
						{container}
						doorSide={container.doorSide}
						units={placed}
						highlighted={data.highlighted}
						{matches}
						{selectedId}
						label={m.map_wall_label({ wall: wallName(view) })}
						editable={data.editable}
						onselect={(unit) => {
							selectedId = unit?.id ?? null;
							whole = false;
						}}
						onmove={(before, after) => commit(before.map(geometryOf), after.map(geometryOf))}
					/>
				{/key}
			{/if}

			{#if pendingTop}
				<div
					class="absolute inset-x-2 top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-white p-3 shadow-lg ring-1 ring-black/10"
					role="alertdialog"
					aria-label={m.map_put_on_top_confirm({ label: pendingTop.label })}
				>
					<p class="min-w-0 flex-1 text-sm font-medium">
						{m.map_put_on_top_confirm({ label: pendingTop.label })}
					</p>
					<button
						type="button"
						class="btn btn-primary"
						onclick={() => pendingTop && commit(pendingTop.before, pendingTop.after)}
						>{m.map_put_on_top()}</button
					>
					<button type="button" class="btn" onclick={() => (pendingTop = null)}>
						{m.action_cancel()}
					</button>
				</div>
			{/if}

			<div
				class="no-print absolute right-2 bottom-2 z-10 flex flex-col gap-2"
				class:hidden={view === '3d'}
			>
				<button
					type="button"
					class="btn h-11 w-11 bg-white px-0 shadow-sm"
					aria-label={m.map_zoom_in()}
					onclick={() => zoomTarget()?.zoomIn()}
				>
					<NavIcon name="add" class="h-5 w-5" />
				</button>
				<button
					type="button"
					class="btn h-11 w-11 bg-white px-0 shadow-sm"
					aria-label={m.map_zoom_out()}
					onclick={() => zoomTarget()?.zoomOut()}
				>
					<svg
						viewBox="0 0 24 24"
						class="h-5 w-5"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						aria-hidden="true"><path d="M5 12h14" /></svg
					>
				</button>
				<button
					type="button"
					class="btn h-11 w-11 bg-white px-0 shadow-sm"
					aria-label={m.map_zoom_fit()}
					onclick={() => zoomTarget()?.fit()}
				>
					<svg
						viewBox="0 0 24 24"
						class="h-5 w-5"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
						><path
							d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"
						/></svg
					>
				</button>
			</div>

			{#if data.editable && edits.last}
				<button
					type="button"
					class="btn no-print absolute bottom-2 left-2 z-10 bg-white shadow-sm"
					disabled={edits.saving}
					onclick={undo}
				>
					{m.map_undo()}
				</button>
			{/if}
		</div>

		{#if message}
			<p
				role="status"
				class="no-print rounded-lg px-3 py-2 text-sm {message.tone === 'error'
					? 'bg-red-50 text-red-800'
					: 'bg-emerald-50 text-emerald-800'}"
			>
				{message.text}
			</p>
		{/if}
		{#if edits.staleNotice}
			<p role="status" class="no-print rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
				{m.map_stale()}
			</p>
		{/if}

		<p class="no-print text-sm text-stone-600">
			{data.editable ? m.map_help_editable() : m.map_help_readonly()}
		</p>

		<!-- Printed with the plan: every unit's name and code. -->
		<!-- "Print the walls": each wall on its own page. -->
		{#if printing === 'walls'}
			{#each walls as wall (wall)}
				<section class="print-wall">
					<h2 class="mb-2 text-base">{m.map_wall_label({ wall: wallName(wall) })}</h2>
					<div class="relative aspect-[4/3] w-full">
						<WallView
							{wall}
							{container}
							doorSide={container.doorSide}
							units={placed}
							label={m.map_wall_label({ wall: wallName(wall) })}
							assumedWidthPx={720}
							onselect={() => {}}
						/>
					</div>
				</section>
			{/each}
		{/if}

		<ol class="print-only print-legend columns-2 text-xs">
			{#each [...placed].sort( (a, b) => a.label.localeCompare( b.label, 'fr', { numeric: true } ) ) as unit (unit.id)}
				<li><span class="font-mono">{unit.code}</span> {unit.label}</li>
			{/each}
		</ol>
	</div>

	<aside class="no-print flex flex-col gap-4">
		<section class="card p-3">
			<div class="flex items-start gap-2">
				<div class="min-w-0 flex-1">
					<h2 class="truncate text-base">{container.name}</h2>
					<p class="text-sm text-stone-600">
						{container.widthCm} × {container.depthCm} × {container.heightCm} cm ·
						{m.field_door_side()} : {doorSideLabel(container.doorSide).toLowerCase()}
					</p>
					{#if !measured}
						<p class="mt-1 text-xs text-amber-700">{m.map_not_measured()}</p>
					{/if}
				</div>
				{#if data.editable}
					<button
						type="button"
						class="btn px-2 py-1 text-xs"
						onclick={() => (editingContainer = !editingContainer)}
					>
						{m.action_edit()}
					</button>
				{/if}
			</div>
			{#if editingContainer}
				<form class="mt-3 flex flex-col gap-2" onsubmit={saveContainer}>
					<input class="input" name="name" value={container.name} aria-label={m.field_name()} />
					<div class="grid grid-cols-3 gap-2">
						{#each [['widthCm', m.field_width], ['depthCm', m.field_depth], ['heightCm', m.field_height]] as const as [key, label] (key)}
							<div>
								<label class="label text-xs" for="container-{key}">{label()}</label>
								<input
									class="input"
									id="container-{key}"
									name={key}
									type="number"
									min="50"
									inputmode="numeric"
									value={container[key]}
								/>
							</div>
						{/each}
					</div>
					<div>
						<label class="label text-xs" for="container-door">{m.field_door_side()}</label>
						<select class="input" id="container-door" name="doorSide" value={container.doorSide}>
							{#each DOOR_SIDES as side (side)}
								<option value={side}>{doorSideLabel(side)}</option>
							{/each}
						</select>
					</div>
					<p class="text-xs text-stone-500">{m.container_dimensions_hint()}</p>
					<div class="flex gap-2">
						<button class="btn btn-primary">{m.action_save()}</button>
						<button type="button" class="btn" onclick={() => (editingContainer = false)}>
							{m.action_cancel()}
						</button>
					</div>
				</form>
			{/if}
		</section>

		{#if highlightedBoxes.length || data.notShown.lent || data.notShown.unstored}
			<section class="card p-3">
				<h2 class="mb-2 text-sm">{m.map_your_items()}</h2>
				<ul class="flex flex-col gap-1 text-sm">
					{#each highlightedBoxes as { box, count } (box.id)}
						<li>
							<button
								type="button"
								class="flex min-h-11 w-full items-center gap-2 rounded px-2 text-left hover:bg-stone-100 {box.id ===
								selectedId
									? 'bg-stone-100'
									: ''}"
								onclick={() => {
									selectedId = box.id;
									whole = false;
								}}
							>
								<span class="chip bg-spotlight text-spotlight-ink">{count}</span>
								<KindIcon kind={box.kind} class="h-4 w-4 shrink-0 text-stone-500" />
								<span class="truncate">{box.label}</span>
								{#if box.posXCm == null}
									<span class="ml-auto text-xs text-stone-500">{m.map_not_placed_one()}</span>
								{/if}
							</button>
						</li>
					{/each}
				</ul>
				{#if data.notShown.lent}
					<p class="mt-2 text-sm text-stone-600">
						{m.map_not_shown_lent({ count: data.notShown.lent })}
					</p>
				{/if}
				{#if data.notShown.unstored}
					<p class="mt-1 text-sm text-stone-600">
						{m.map_not_shown_unstored({ count: data.notShown.unstored })}
					</p>
				{/if}
			</section>
		{/if}

		{#if desktop.current}
			<section class="card p-3">{@render panel('side')}</section>
		{/if}

		{#if data.editable}
			<section class="card p-3">
				{#if adding}
					<h2 class="mb-2 text-sm">{m.map_add_kind()}</h2>
					<div class="grid grid-cols-2 gap-2">
						{#each BOX_KINDS as kind (kind)}
							<button
								type="button"
								class="btn min-h-11 justify-start"
								onclick={() => addUnit(kind)}
							>
								<KindIcon {kind} class="h-5 w-5 shrink-0" />{kindLabel(kind)}
							</button>
						{/each}
					</div>
					<button type="button" class="btn btn-ghost mt-2 w-full" onclick={() => (adding = false)}>
						{m.action_cancel()}
					</button>
				{:else}
					<button type="button" class="btn w-full" onclick={() => (adding = true)}>
						<NavIcon name="add" class="h-4 w-4" />{m.map_add_unit()}
					</button>
				{/if}
			</section>
		{/if}

		{#if unplaced.length}
			<section class="card p-3">
				<h2 class="mb-2 text-sm">{m.map_unplaced()} ({unplaced.length})</h2>
				<ul class="flex flex-col gap-1 text-sm">
					{#each unplaced as box (box.id)}
						<li class="flex items-center gap-2">
							<button
								type="button"
								class="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded px-2 text-left hover:bg-stone-100 {box.id ===
								selectedId
									? 'bg-stone-100'
									: ''}"
								onclick={() => {
									selectedId = box.id;
									whole = false;
								}}
							>
								<KindIcon kind={box.kind} class="h-4 w-4 shrink-0 text-stone-500" />
								<span class="truncate">{box.label}</span>
							</button>
							{#if data.editable}
								<button
									type="button"
									class="btn px-3"
									disabled={edits.saving}
									onclick={() => place(box)}>{m.map_place()}</button
								>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if warnings.size}
			<section class="card p-3">
				<p class="text-sm text-red-800">{m.map_layout_warnings({ count: warnings.size })}</p>
				<ul class="mt-2 flex max-h-48 flex-col gap-1 overflow-y-auto text-sm">
					{#each placed.filter((unit) => warnings.has(unit.id)) as unit (unit.id)}
						<li>
							<button
								type="button"
								class="flex min-h-11 w-full items-center gap-2 rounded px-2 text-left hover:bg-stone-100"
								onclick={() => {
									selectedId = unit.id;
									whole = false;
								}}
							>
								<KindIcon kind={unit.kind} class="h-4 w-4 shrink-0 text-red-700" />
								<span class="truncate">{unit.label}</span>
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	</aside>
</div>

{#if !desktop.current}
	<FilterSheet
		bind:open={sheetOpen}
		title={selectedUnit && whole
			? m.map_stack_units({ count: selectedStack.length })
			: (selectedUnit?.label ?? selectedUnplaced?.label ?? m.map_title())}
		doneLabel={m.action_close()}
	>
		{@render panel('sheet')}
	</FilterSheet>
{/if}

<style>
	.print-only {
		display: none;
	}
	.print-wall {
		display: none;
	}
	@media print {
		.print-only {
			display: block;
		}
		.map-frame {
			height: auto;
			aspect-ratio: 4 / 3;
			break-inside: avoid;
			box-shadow: none;
		}
		[data-printing='walls'] .map-frame,
		[data-printing='walls'] .print-legend {
			display: none;
		}
		.print-wall {
			display: block;
			break-after: page;
		}
	}
</style>
