import type { BoxKind, DoorSide } from '../generated/prisma/enums';

// Shared geometry helpers for the container map (page, scene and tests). Units are cm.

/** A 20 ft shipping container, used until the real container is measured. */
export const DEFAULT_CONTAINER = { widthCm: 590, depthCm: 235, heightCm: 239 };

export const BOX_KINDS: BoxKind[] = ['PLASTIC_BOX', 'CARDBOARD_BOX', 'CANVAS_BAG', 'RACK', 'OTHER'];
export const DOOR_SIDES: DoorSide[] = ['FRONT', 'BACK', 'LEFT', 'RIGHT'];

/** Typical size of each kind, used when a unit has no measurements. */
export const KIND_DEFAULTS: Record<
	BoxKind,
	{ widthCm: number; depthCm: number; heightCm: number }
> = {
	PLASTIC_BOX: { widthCm: 60, depthCm: 40, heightCm: 40 },
	CARDBOARD_BOX: { widthCm: 60, depthCm: 40, heightCm: 40 },
	CANVAS_BAG: { widthCm: 55, depthCm: 35, heightCm: 35 },
	// A clothes rail on wheels; clothes hang from its bar.
	RACK: { widthCm: 120, depthCm: 45, heightCm: 170 },
	OTHER: { widthCm: 60, depthCm: 40, heightCm: 40 }
};

export type Placed = {
	id: string;
	kind: BoxKind;
	posXCm: number;
	posYCm: number;
	posZCm: number;
	widthCm: number;
	depthCm: number;
	heightCm: number;
};

type Footprint = Pick<Placed, 'posXCm' | 'posYCm' | 'widthCm' | 'depthCm'>;

export function overlapsXY(a: Footprint, b: Footprint) {
	return (
		a.posXCm < b.posXCm + b.widthCm &&
		b.posXCm < a.posXCm + a.widthCm &&
		a.posYCm < b.posYCm + b.depthCm &&
		b.posYCm < a.posYCm + a.depthCm
	);
}

/**
 * Surfaces `box` can rest on within its footprint: the floor and the tops of other units.
 * Clothes rails stand on the floor and nothing rests on them.
 */
export function restLevels(box: Placed, others: Placed[]) {
	if (box.kind === 'RACK') return [0];
	const levels = new Set<number>([0]);
	for (const other of others) {
		if (other.id === box.id || other.kind === 'RACK' || !overlapsXY(box, other)) continue;
		levels.add(other.posZCm + other.heightCm);
	}
	return [...levels].sort((a, b) => a - b);
}

/** Level, among those `box` can rest on, closest to its current height. */
export function nearestRestLevel(box: Placed, others: Placed[]) {
	return restLevels(box, others).reduce((best, level) =>
		Math.abs(level - box.posZCm) < Math.abs(best - box.posZCm) ? level : best
	);
}

/** First floor spot, scanning from the back-left, where `box` fits without overlapping others. */
export function freeFloorSpot(
	box: { id: string; widthCm: number; depthCm: number; heightCm: number },
	others: Placed[],
	container: Omit<ContainerSize, 'heightCm'>,
	step = 10
) {
	// Only units whose height range meets the floor level matter (shelf boxes do not block the floor).
	const blocking = others.filter((other) => other.id !== box.id && other.posZCm < box.heightCm);
	const door = doorZone(container);
	if (door) blocking.push({ ...door, id: '\u0000door', kind: 'OTHER', posZCm: 0, heightCm: 0 });
	for (let posYCm = 0; posYCm + box.depthCm <= container.depthCm; posYCm += step) {
		for (let posXCm = 0; posXCm + box.widthCm <= container.widthCm; posXCm += step) {
			const candidate = { posXCm, posYCm, widthCm: box.widthCm, depthCm: box.depthCm };
			if (!blocking.some((other) => overlapsXY(candidate, other))) return { posXCm, posYCm };
		}
	}
	return { posXCm: 0, posYCm: 0 };
}

// ---- 2D plan and wall views ----------------------------------------------------------------
// Rules shared by the map page and the server, which checks every layout change again.

export type Wall = 'BACK' | 'FRONT' | 'LEFT' | 'RIGHT';
/** Tab order on the map: the back wall first, the door wall's position depends on the container. */
export const WALLS: Wall[] = ['BACK', 'LEFT', 'RIGHT', 'FRONT'];

/** The walls units can stand against: every wall but the door's. */
export function storageWalls(doorSide: DoorSide | undefined) {
	return WALLS.filter((wall) => wall !== doorSide);
}

/** Why a unit cannot stand where it is. */
export type Problem =
	'OUT_OF_BOUNDS' | 'OVERLAP' | 'NOT_SUPPORTED' | 'RACK_STACKED' | 'BLOCKS_DOOR';

/** Without `doorSide` the whole floor is usable (no door zone). */
export type ContainerSize = {
	widthCm: number;
	depthCm: number;
	heightCm: number;
	doorSide?: DoorSide;
};

/** Depth of the strip along the door wall where nothing may stand, so the door stays clear. */
export const DOOR_CLEARANCE_CM = 10;

/** Floor strip kept clear in front of the door, or null when the door side is unknown. */
export function doorZone(container: Omit<ContainerSize, 'heightCm'>): Footprint | null {
	const { widthCm: W, depthCm: D } = container;
	const clear = Math.min(DOOR_CLEARANCE_CM, W, D);
	switch (container.doorSide) {
		case 'FRONT':
			return { posXCm: 0, posYCm: D - clear, widthCm: W, depthCm: clear };
		case 'BACK':
			return { posXCm: 0, posYCm: 0, widthCm: W, depthCm: clear };
		case 'LEFT':
			return { posXCm: 0, posYCm: 0, widthCm: clear, depthCm: D };
		case 'RIGHT':
			return { posXCm: W - clear, posYCm: 0, widthCm: clear, depthCm: D };
		default:
			return null;
	}
}

/** Where a unit of this size may stand on the floor: its lowest and highest x and y. */
function floorRange(container: Omit<ContainerSize, 'heightCm'>, size: Footprint) {
	const clear = doorZone(container)
		? Math.min(DOOR_CLEARANCE_CM, container.widthCm, container.depthCm)
		: 0;
	const minX = container.doorSide === 'LEFT' ? clear : 0;
	const minY = container.doorSide === 'BACK' ? clear : 0;
	const maxX = container.widthCm - size.widthCm - (container.doorSide === 'RIGHT' ? clear : 0);
	const maxY = container.depthCm - size.depthCm - (container.doorSide === 'FRONT' ? clear : 0);
	return { minX, minY, maxX: Math.max(minX, maxX), maxY: Math.max(minY, maxY) };
}

type StoredUnit = {
	id: string;
	kind: BoxKind;
	posXCm: number | null;
	posYCm: number | null;
	posZCm: number | null;
	widthCm: number | null;
	depthCm: number | null;
	heightCm: number | null;
};

/** The unit with its sizes resolved (kind defaults), or null when it is not placed. */
export function resolveUnit<T extends StoredUnit>(box: T): (Omit<T, keyof Placed> & Placed) | null {
	if (box.posXCm == null || box.posYCm == null) return null;
	const defaults = KIND_DEFAULTS[box.kind];
	return {
		...box,
		posXCm: box.posXCm,
		posYCm: box.posYCm,
		posZCm: box.posZCm ?? 0,
		widthCm: box.widthCm ?? defaults.widthCm,
		depthCm: box.depthCm ?? defaults.depthCm,
		heightCm: box.heightCm ?? defaults.heightCm
	};
}

export function overlaps3D(a: Placed, b: Placed) {
	return overlapsXY(a, b) && a.posZCm < b.posZCm + b.heightCm && b.posZCm < a.posZCm + a.heightCm;
}

/** First rule `unit` breaks among the others (excluding itself), or null when it may stand there. */
export function placementProblem(
	unit: Placed,
	others: Placed[],
	container: ContainerSize
): Problem | null {
	const rest = others.filter((other) => other.id !== unit.id);
	if (
		unit.widthCm <= 0 ||
		unit.depthCm <= 0 ||
		unit.heightCm <= 0 ||
		unit.posXCm < 0 ||
		unit.posYCm < 0 ||
		unit.posZCm < 0 ||
		unit.posXCm + unit.widthCm > container.widthCm ||
		unit.posYCm + unit.depthCm > container.depthCm ||
		unit.posZCm + unit.heightCm > container.heightCm
	)
		return 'OUT_OF_BOUNDS';
	const door = doorZone(container);
	if (door && overlapsXY(unit, door)) return 'BLOCKS_DOOR';
	if (rest.some((other) => overlaps3D(unit, other))) return 'OVERLAP';
	if (unit.posZCm > 0) {
		const below = rest.filter(
			(other) => overlapsXY(unit, other) && other.posZCm + other.heightCm === unit.posZCm
		);
		if (!below.length || below.some((other) => other.kind === 'RACK')) return 'NOT_SUPPORTED';
		if (unit.kind === 'RACK') return 'RACK_STACKED';
	}
	return null;
}

/** Units sharing floor space (overlapping footprints, chained), each sorted bottom to top. */
export function stacksOf<T extends Placed>(units: T[]): T[][] {
	const parent = units.map((_, index) => index);
	const find = (index: number): number =>
		parent[index] === index ? index : (parent[index] = find(parent[index]));
	for (let a = 0; a < units.length; a++)
		for (let b = a + 1; b < units.length; b++)
			if (overlapsXY(units[a], units[b])) parent[find(a)] = find(b);
	const groups = new Map<number, T[]>();
	units.forEach((unit, index) => {
		const root = find(index);
		groups.set(root, [...(groups.get(root) ?? []), unit]);
	});
	const minOf = (group: T[], key: 'posXCm' | 'posYCm') =>
		Math.min(...group.map((unit) => unit[key]));
	return [...groups.values()]
		.map((group) =>
			group.sort((a, b) => a.posZCm - b.posZCm || a.heightCm - b.heightCm || (a.id < b.id ? -1 : 1))
		)
		.sort(
			(a, b) => minOf(a, 'posYCm') - minOf(b, 'posYCm') || minOf(a, 'posXCm') - minOf(b, 'posXCm')
		);
}

/** A stack whose units all share floor space with each other, so its order can be changed. */
export function isSimpleStack(units: Placed[]) {
	return units.every((a) => units.every((b) => a === b || overlapsXY(a, b)));
}

/** Bounding rectangle of a stack on the floor. */
export function footprintOf(units: Placed[]) {
	const posXCm = Math.min(...units.map((unit) => unit.posXCm));
	const posYCm = Math.min(...units.map((unit) => unit.posYCm));
	return {
		posXCm,
		posYCm,
		widthCm: Math.max(...units.map((unit) => unit.posXCm + unit.widthCm)) - posXCm,
		depthCm: Math.max(...units.map((unit) => unit.posYCm + unit.depthCm)) - posYCm
	};
}

/** Other units whose height range meets `unit`'s: the ones it can touch or line up with. */
function sameLevelAs(unit: Placed, others: Placed[]) {
	return others.filter(
		(other) =>
			other.id !== unit.id &&
			unit.posZCm < other.posZCm + other.heightCm &&
			other.posZCm < unit.posZCm + unit.heightCm
	);
}

/**
 * Snaps a floor position, within `threshold` cm, to the walls, against the sides of neighbouring
 * units, and in line with the left edge, centre or right edge (front, centre, back) of any unit at
 * the same height, however far; then keeps the unit on the usable floor (inside, clear of the door).
 */
export function snapFloorPosition(
	unit: Placed,
	others: Placed[],
	container: ContainerSize,
	threshold = 10
) {
	const sameLevel = sameLevelAs(unit, others);
	const near = (a0: number, a1: number, b0: number, b1: number) =>
		a0 < b1 + threshold && b0 < a1 + threshold;
	const snapAxis = (value: number, candidates: number[]) => {
		let best = value;
		let bestDistance = threshold + 1;
		for (const candidate of candidates) {
			const distance = Math.abs(candidate - value);
			if (distance <= threshold && distance < bestDistance) {
				best = candidate;
				bestDistance = distance;
			}
		}
		return best;
	};
	const range = floorRange(container, unit);
	const xCandidates = [range.minX, range.maxX];
	const yCandidates = [range.minY, range.maxY];
	for (const other of sameLevel) {
		// Against its sides, when the two are next to each other.
		if (near(unit.posYCm, unit.posYCm + unit.depthCm, other.posYCm, other.posYCm + other.depthCm))
			xCandidates.push(other.posXCm + other.widthCm, other.posXCm - unit.widthCm);
		if (near(unit.posXCm, unit.posXCm + unit.widthCm, other.posXCm, other.posXCm + other.widthCm))
			yCandidates.push(other.posYCm + other.depthCm, other.posYCm - unit.depthCm);
		// In line with it, at any distance.
		xCandidates.push(
			other.posXCm,
			other.posXCm + other.widthCm / 2 - unit.widthCm / 2,
			other.posXCm + other.widthCm - unit.widthCm
		);
		yCandidates.push(
			other.posYCm,
			other.posYCm + other.depthCm / 2 - unit.depthCm / 2,
			other.posYCm + other.depthCm - unit.depthCm
		);
	}
	const clamp = (value: number, min: number, max: number) => Math.min(Math.max(min, value), max);
	return {
		posXCm: clamp(Math.round(snapAxis(unit.posXCm, xCandidates)), range.minX, range.maxX),
		posYCm: clamp(Math.round(snapAxis(unit.posYCm, yCandidates)), range.minY, range.maxY)
	};
}

/** A line on the plan showing that a unit is in line with another: `at` on `axis`, `from`–`to` across. */
export type Guide = { axis: 'x' | 'y'; at: number; from: number; to: number };

/**
 * Guides for the edges and centres `unit` shares with units at the same height (left with left,
 * centre with centre, right with right; same for front and back), each spanning both units.
 */
export function alignmentGuides(unit: Placed, others: Placed[]): Guide[] {
	const lines = (start: number, size: number) => [start, start + size / 2, start + size];
	const guides = new Map<string, Guide>();
	const add = (axis: Guide['axis'], at: number, from: number, to: number) => {
		const key = `${axis}${at}`;
		const known = guides.get(key);
		guides.set(key, {
			axis,
			at,
			from: Math.min(from, known?.from ?? from),
			to: Math.max(to, known?.to ?? to)
		});
	};
	const same = (a: number, b: number) => Math.abs(a - b) < 0.5;
	for (const other of sameLevelAs(unit, others)) {
		const unitX = lines(unit.posXCm, unit.widthCm);
		const otherX = lines(other.posXCm, other.widthCm);
		const unitY = lines(unit.posYCm, unit.depthCm);
		const otherY = lines(other.posYCm, other.depthCm);
		const spanY = [Math.min(unit.posYCm, other.posYCm), Math.max(unitY[2], otherY[2])];
		const spanX = [Math.min(unit.posXCm, other.posXCm), Math.max(unitX[2], otherX[2])];
		for (let i = 0; i < 3; i++) {
			if (same(unitX[i], otherX[i])) add('x', otherX[i], spanY[0], spanY[1]);
			if (same(unitY[i], otherY[i])) add('y', otherY[i], spanX[0], spanX[1]);
		}
	}
	return [...guides.values()];
}

/** A quarter turn: width and depth swap around the unit's centre, kept inside the usable floor. */
export function quarterTurn(unit: Placed, container: ContainerSize) {
	const widthCm = unit.depthCm;
	const depthCm = unit.widthCm;
	const range = floorRange(container, { posXCm: 0, posYCm: 0, widthCm, depthCm });
	const clamp = (value: number, min: number, max: number) => Math.min(Math.max(min, value), max);
	return {
		posXCm: clamp(Math.round(unit.posXCm + unit.widthCm / 2 - widthCm / 2), range.minX, range.maxX),
		posYCm: clamp(Math.round(unit.posYCm + unit.depthCm / 2 - depthCm / 2), range.minY, range.maxY),
		widthCm,
		depthCm
	};
}

/** Top of the first stack (not a clothes rail) where `unit` fits, or null. */
export function freeStackSpot(
	unit: { id: string; kind: BoxKind; widthCm: number; depthCm: number; heightCm: number },
	units: Placed[],
	container: ContainerSize
) {
	if (unit.kind === 'RACK') return null;
	for (const stack of stacksOf(units.filter((other) => other.id !== unit.id))) {
		const top = stack.reduce((a, b) => (b.posZCm + b.heightCm > a.posZCm + a.heightCm ? b : a));
		if (top.kind === 'RACK') continue;
		const spot = { posXCm: top.posXCm, posYCm: top.posYCm, posZCm: top.posZCm + top.heightCm };
		const candidate = { ...unit, ...spot };
		if (!placementProblem(candidate, units, container)) return spot;
	}
	return null;
}

/** "<kind name> <n>" with the first number not used yet. */
export function nextUnitLabel(kindName: string, labels: string[]) {
	const used = new Set(labels.map((label) => label.trim().toLocaleLowerCase('fr')));
	for (let n = 1; ; n++) {
		const label = `${kindName} ${n}`;
		if (!used.has(label.toLocaleLowerCase('fr'))) return label;
	}
}

export type WallUnit<T extends Placed> = {
	unit: T;
	/** From the left end of the wall, as seen from inside the container facing it. */
	left: number;
	width: number;
	bottom: number;
	height: number;
};

/** Units standing against `wall` (within `threshold` cm), drawn from the side. */
export function wallUnits<T extends Placed>(
	wall: Wall,
	units: T[],
	container: ContainerSize,
	threshold = 10
) {
	const { widthCm: W, depthCm: D } = container;
	const along = wall === 'BACK' || wall === 'FRONT';
	const view = (unit: T): Omit<WallUnit<T>, 'unit' | 'bottom' | 'height'> | null => {
		switch (wall) {
			case 'BACK':
				return unit.posYCm <= threshold ? { left: unit.posXCm, width: unit.widthCm } : null;
			case 'FRONT':
				return unit.posYCm + unit.depthCm >= D - threshold
					? { left: W - unit.posXCm - unit.widthCm, width: unit.widthCm }
					: null;
			case 'LEFT':
				return unit.posXCm <= threshold
					? { left: D - unit.posYCm - unit.depthCm, width: unit.depthCm }
					: null;
			case 'RIGHT':
				return unit.posXCm + unit.widthCm >= W - threshold
					? { left: unit.posYCm, width: unit.depthCm }
					: null;
		}
	};
	const shown: WallUnit<T>[] = [];
	for (const unit of units) {
		const side = view(unit);
		if (side) shown.push({ unit, ...side, bottom: unit.posZCm, height: unit.heightCm });
	}
	return {
		wall,
		length: along ? W : D,
		height: container.heightCm,
		units: shown.sort((a, b) => a.left - b.left || a.bottom - b.bottom)
	};
}

/** Floor offset for moving `along` cm to the right along `wall`, as seen from inside facing it. */
export function alongWall(wall: Wall, along: number) {
	switch (wall) {
		case 'BACK':
			return { dx: along, dy: 0 };
		case 'FRONT':
			return { dx: -along, dy: 0 };
		case 'LEFT':
			return { dx: 0, dy: -along };
		case 'RIGHT':
			return { dx: 0, dy: along };
	}
}

/** `unit` and every unit resting on it, directly or through others: they move together. */
export function carriedUnits<T extends Placed>(unit: T, units: T[]) {
	const carried = [unit];
	for (let i = 0; i < carried.length; i++) {
		const below = carried[i];
		for (const other of units) {
			if (
				!carried.includes(other) &&
				other.posZCm === below.posZCm + below.heightCm &&
				overlapsXY(other, below)
			)
				carried.push(other);
		}
	}
	return carried;
}

/**
 * Drag on a wall view: `group` (a unit and what rests on it) slides `along` cm along the wall,
 * snapping to neighbours and staying at its distance from the wall, and lands on the surface
 * (floor or top of a unit) nearest to where it was dropped, `up` cm above where it was.
 * `shift` is the move as drawn on the wall; `problem` is why it cannot stand there, if any.
 */
export function wallMove<T extends Placed>(
	wall: Wall,
	group: T[],
	units: Placed[],
	container: ContainerSize,
	along: number,
	up: number
) {
	const ids = new Set(group.map((unit) => unit.id));
	const others = units.filter((unit) => !ids.has(unit.id));
	const base = group.reduce((a, b) => (b.posZCm < a.posZCm ? b : a));
	const offset = alongWall(wall, along);
	const area = footprintOf(group);
	const bottom = base.posZCm;
	const top = Math.max(...group.map((unit) => unit.posZCm + unit.heightCm));
	const snapped = snapFloorPosition(
		{
			id: '\u0000drag',
			kind: 'OTHER',
			...area,
			posXCm: area.posXCm + offset.dx,
			posYCm: area.posYCm + offset.dy,
			posZCm: bottom,
			heightCm: top - bottom
		},
		others,
		container
	);
	const sideways = wall === 'BACK' || wall === 'FRONT';
	const dx = sideways ? snapped.posXCm - area.posXCm : 0;
	const dy = sideways ? 0 : snapped.posYCm - area.posYCm;
	const level = nearestRestLevel(
		{ ...base, posXCm: base.posXCm + dx, posYCm: base.posYCm + dy, posZCm: bottom + up },
		others
	);
	const lift = level - bottom;
	const moved = group.map((unit) => ({
		...unit,
		posXCm: unit.posXCm + dx,
		posYCm: unit.posYCm + dy,
		posZCm: unit.posZCm + lift
	}));
	const layout = [...others, ...moved];
	const problem =
		moved.map((unit) => placementProblem(unit, layout, container)).find(Boolean) ?? null;
	const shiftAlong = { BACK: dx, FRONT: -dx, LEFT: -dy, RIGHT: dy }[wall];
	return { units: moved, problem, shift: { along: shiftAlong, up: lift } };
}

/** New heights for a stack in the given order, bottom to top; throws a RangeError naming the problem. */
export function restack(order: Placed[], container: ContainerSize) {
	let level = 0;
	return order.map((unit, index) => {
		if (unit.kind === 'RACK' && index > 0) throw new RangeError('RACK_STACKED');
		if (index > 0 && order[index - 1].kind === 'RACK') throw new RangeError('RACK_STACKED');
		const posZCm = level;
		level += unit.heightCm;
		if (level > container.heightCm) throw new RangeError('OUT_OF_BOUNDS');
		return { id: unit.id, posZCm };
	});
}
