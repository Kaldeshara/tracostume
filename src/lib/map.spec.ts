import { describe, expect, it } from 'vitest';
import type { BoxKind } from '../generated/prisma/enums';
import {
	alignmentGuides,
	alongWall,
	carriedUnits,
	footprintOf,
	freeFloorSpot,
	freeStackSpot,
	isSimpleStack,
	nearestRestLevel,
	nextUnitLabel,
	overlaps3D,
	overlapsXY,
	placementProblem,
	quarterTurn,
	resolveUnit,
	restack,
	restLevels,
	snapFloorPosition,
	stacksOf,
	storageWalls,
	wallMove,
	wallUnits
} from './map';

const box = (
	id: string,
	x: number,
	y: number,
	z = 0,
	w = 60,
	d = 40,
	h = 40,
	kind: BoxKind = 'PLASTIC_BOX'
) => ({ id, kind, posXCm: x, posYCm: y, posZCm: z, widthCm: w, depthCm: d, heightCm: h });

describe('overlapsXY', () => {
	it('detects overlapping footprints and ignores touching edges', () => {
		expect(overlapsXY(box('a', 0, 0), box('b', 30, 20))).toBe(true);
		expect(overlapsXY(box('a', 0, 0), box('b', 60, 0))).toBe(false);
	});
});

describe('restLevels / nearestRestLevel', () => {
	const rail = box('r', 0, 0, 0, 120, 45, 170, 'RACK');
	it('offers the floor and box tops under the footprint, never a clothes rail', () => {
		const others = [
			rail,
			box('b', 300, 0, 0),
			box('c', 10, 10, 0, 60, 40, 30),
			box('d', 10, 10, 30)
		];
		expect(restLevels(box('a', 10, 5), others)).toEqual([0, 30, 70]);
	});
	it('picks the level closest to the current height', () => {
		const others = [box('c', 10, 10, 0, 60, 40, 30), box('d', 10, 10, 30)];
		expect(nearestRestLevel(box('a', 10, 5, 60), others)).toBe(70);
		expect(nearestRestLevel(box('a', 10, 5, 10), others)).toBe(0);
		expect(nearestRestLevel(box('a', 300, 5, 100), others)).toBe(0);
	});
	it('keeps clothes rails on the floor', () => {
		expect(restLevels(box('r2', 0, 0, 50, 120, 45, 170, 'RACK'), [rail])).toEqual([0]);
	});
});

describe('freeFloorSpot', () => {
	it('skips occupied floor space but not boxes up on shelves', () => {
		const container = { widthCm: 200, depthCm: 100 };
		expect(freeFloorSpot(box('a', 0, 0), [box('b', 0, 0)], container)).toEqual({
			posXCm: 60,
			posYCm: 0
		});
		expect(freeFloorSpot(box('a', 0, 0), [box('b', 0, 0, 150)], container)).toEqual({
			posXCm: 0,
			posYCm: 0
		});
	});
});

const container = { widthCm: 300, depthCm: 200, heightCm: 200 };

describe('resolveUnit', () => {
	it('fills missing sizes from the kind and treats a missing height level as the floor', () => {
		const stored = {
			id: 'a',
			kind: 'RACK' as const,
			posXCm: 10,
			posYCm: 20,
			posZCm: null,
			widthCm: null,
			depthCm: 50,
			heightCm: null
		};
		expect(resolveUnit(stored)).toMatchObject({
			posZCm: 0,
			widthCm: 120,
			depthCm: 50,
			heightCm: 170
		});
	});
	it('returns null for a unit that is not placed', () => {
		expect(
			resolveUnit({
				id: 'a',
				kind: 'OTHER',
				posXCm: null,
				posYCm: 5,
				posZCm: 0,
				widthCm: 1,
				depthCm: 1,
				heightCm: 1
			})
		).toBeNull();
	});
});

describe('placementProblem', () => {
	it('accepts a unit inside the container, touching its neighbours', () => {
		expect(placementProblem(box('a', 60, 0), [box('b', 0, 0)], container)).toBeNull();
		expect(placementProblem(box('a', 240, 160), [], container)).toBeNull();
	});
	it('refuses a unit leaving the container on any axis, including above the ceiling', () => {
		expect(placementProblem(box('a', -1, 0), [], container)).toBe('OUT_OF_BOUNDS');
		expect(placementProblem(box('a', 241, 0), [], container)).toBe('OUT_OF_BOUNDS');
		expect(placementProblem(box('a', 0, 161), [], container)).toBe('OUT_OF_BOUNDS');
		const tower = [box('b', 0, 0, 0, 60, 40, 170)];
		expect(placementProblem(box('a', 0, 0, 170), tower, container)).toBe('OUT_OF_BOUNDS');
	});
	it('refuses overlapping units but not the unit itself', () => {
		const a = box('a', 30, 20);
		expect(placementProblem(a, [box('b', 0, 0)], container)).toBe('OVERLAP');
		expect(placementProblem(a, [a], container)).toBeNull();
	});
	it('accepts a unit resting exactly on another, refuses one floating or on a rail', () => {
		const below = box('b', 0, 0);
		expect(placementProblem(box('a', 10, 0, 40), [below], container)).toBeNull();
		expect(placementProblem(box('a', 10, 0, 50), [below], container)).toBe('NOT_SUPPORTED');
		const rail = box('r', 0, 0, 0, 120, 45, 100, 'RACK');
		expect(placementProblem(box('a', 0, 0, 100), [rail], container)).toBe('NOT_SUPPORTED');
	});
	it('refuses a clothes rail standing on a unit', () => {
		const rail = box('r', 0, 0, 40, 60, 40, 100, 'RACK');
		expect(placementProblem(rail, [box('b', 0, 0)], container)).toBe('RACK_STACKED');
	});
});

describe('overlaps3D', () => {
	it('needs both the footprints and the heights to meet', () => {
		expect(overlaps3D(box('a', 0, 0), box('b', 10, 10, 39))).toBe(true);
		expect(overlaps3D(box('a', 0, 0), box('b', 10, 10, 40))).toBe(false);
	});
});

describe('stacksOf', () => {
	it('groups units sharing floor space, bottom to top', () => {
		const stacks = stacksOf([
			box('top', 0, 0, 80),
			box('alone', 200, 0),
			box('bottom', 0, 0, 0),
			box('middle', 0, 0, 40)
		]);
		expect(stacks.map((stack) => stack.map((unit) => unit.id))).toEqual([
			['bottom', 'middle', 'top'],
			['alone']
		]);
	});
	it('keeps side-by-side units apart and chains partial overlaps', () => {
		expect(stacksOf([box('a', 0, 0), box('b', 60, 0)])).toHaveLength(2);
		const chain = stacksOf([box('a', 0, 0), box('b', 50, 0, 40), box('c', 100, 0)]);
		expect(chain).toHaveLength(1);
		expect(isSimpleStack(chain[0])).toBe(false);
		expect(isSimpleStack([box('a', 0, 0), box('b', 10, 0, 40)])).toBe(true);
		expect(footprintOf(chain[0])).toEqual({ posXCm: 0, posYCm: 0, widthCm: 160, depthCm: 40 });
	});
});

describe('snapFloorPosition', () => {
	it('snaps to the walls within 10 cm and not beyond', () => {
		expect(snapFloorPosition(box('a', 8, 50), [], container)).toEqual({ posXCm: 0, posYCm: 50 });
		expect(snapFloorPosition(box('a', 232, 155), [], container)).toEqual({
			posXCm: 240,
			posYCm: 160
		});
		expect(snapFloorPosition(box('a', 20, 50), [], container)).toEqual({ posXCm: 20, posYCm: 50 });
	});
	it("snaps against a neighbour's edge at the same height only", () => {
		expect(snapFloorPosition(box('a', 66, 100), [box('b', 0, 100)], container)).toEqual({
			posXCm: 60,
			posYCm: 100
		});
		expect(snapFloorPosition(box('a', 66, 100), [box('b', 0, 100, 100)], container)).toEqual({
			posXCm: 66,
			posYCm: 100
		});
	});
	it('lines up edges and centres with a unit at the same height, however far', () => {
		// b: x 100–160, y 0–40. a (60 × 40) dragged far in front of it, 6 cm off each line.
		const b = box('b', 100, 0);
		expect(snapFloorPosition(box('a', 106, 120), [b], container).posXCm).toBe(100);
		expect(snapFloorPosition(box('a', 94, 120), [b], container).posXCm).toBe(100);
		// Narrower unit (30 wide): centre on 130, right edge on 160.
		expect(snapFloorPosition(box('a', 111, 120, 0, 30), [b], container).posXCm).toBe(115);
		expect(snapFloorPosition(box('a', 126, 120, 0, 30), [b], container).posXCm).toBe(130);
		// Beside it, 150 cm away: front edges in line.
		expect(snapFloorPosition(box('a', 220, 7), [box('c', 0, 0)], container).posYCm).toBe(0);
		// Not with a unit on a shelf above.
		expect(snapFloorPosition(box('a', 106, 120), [box('b', 100, 0, 100)], container).posXCm).toBe(
			106
		);
	});
	it('keeps the unit inside the container', () => {
		expect(snapFloorPosition(box('a', 290, -30), [], container)).toEqual({
			posXCm: 240,
			posYCm: 0
		});
	});
});

describe('quarterTurn', () => {
	it('swaps width and depth around the centre', () => {
		expect(quarterTurn(box('a', 100, 100, 0, 60, 40), container)).toEqual({
			posXCm: 110,
			posYCm: 90,
			widthCm: 40,
			depthCm: 60
		});
	});
	it('stays inside the container against a wall', () => {
		expect(quarterTurn(box('r', 0, 0, 0, 120, 45), container)).toMatchObject({
			posXCm: 38,
			posYCm: 0,
			widthCm: 45,
			depthCm: 120
		});
	});
});

describe('freeStackSpot', () => {
	it('puts a unit on the first stack with room, skipping rails and the ceiling', () => {
		const units = [
			box('rail', 0, 0, 0, 60, 40, 100, 'RACK'),
			box('tall', 100, 0, 0, 60, 40, 180),
			box('low', 200, 0, 0, 60, 40, 40)
		];
		expect(freeStackSpot(box('new', 0, 0), units, container)).toEqual({
			posXCm: 200,
			posYCm: 0,
			posZCm: 40
		});
		expect(freeStackSpot(box('new', 0, 0, 0, 60, 40, 170), units, container)).toBeNull();
		expect(freeStackSpot(box('new', 0, 0, 0, 60, 40, 40, 'RACK'), units, container)).toBeNull();
	});
});

describe('nextUnitLabel', () => {
	it('uses the first free number for the kind', () => {
		expect(nextUnitLabel('Boîte', [])).toBe('Boîte 1');
		expect(nextUnitLabel('Boîte', ['Boîte 1', 'boîte 2', 'Boîte 4'])).toBe('Boîte 3');
	});
});

describe('wallUnits', () => {
	const units = [
		box('backLeft', 0, 0), // corner: back and left walls
		box('backStack', 100, 5, 0),
		box('backStackTop', 100, 5, 40),
		box('middle', 120, 80),
		box('front', 240, 160), // front-right corner: front and right walls
		box('left', 0, 100, 0, 40, 60)
	];
	it('shows the back wall left to right with x ascending, bottom to top', () => {
		const view = wallUnits('BACK', units, container);
		expect(view.length).toBe(300);
		expect(view.units.map((entry) => [entry.unit.id, entry.left, entry.bottom])).toEqual([
			['backLeft', 0, 0],
			['backStack', 100, 0],
			['backStackTop', 100, 40]
		]);
	});
	it('mirrors the front wall', () => {
		const view = wallUnits('FRONT', units, container);
		expect(view.units.map((entry) => [entry.unit.id, entry.left])).toEqual([['front', 0]]);
	});
	it('shows the left wall with the front on the left and the right wall with the back on the left', () => {
		const left = wallUnits('LEFT', units, container);
		expect(left.length).toBe(200);
		expect(left.units.map((entry) => [entry.unit.id, entry.left, entry.width])).toEqual([
			['left', 40, 60],
			['backLeft', 160, 40]
		]);
		const right = wallUnits('RIGHT', units, container);
		expect(right.units.map((entry) => [entry.unit.id, entry.left])).toEqual([['front', 160]]);
	});
	it('leaves out units in the middle of the floor', () => {
		for (const wall of ['BACK', 'FRONT', 'LEFT', 'RIGHT'] as const)
			expect(wallUnits(wall, units, container).units.map((entry) => entry.unit.id)).not.toContain(
				'middle'
			);
	});
});

describe('restack', () => {
	it('stacks units in the given order from the floor', () => {
		const order = [box('c', 0, 0, 80, 60, 40, 30), box('a', 0, 0, 0), box('b', 0, 0, 40)];
		expect(restack(order, container)).toEqual([
			{ id: 'c', posZCm: 0 },
			{ id: 'a', posZCm: 30 },
			{ id: 'b', posZCm: 70 }
		]);
	});
	it('refuses a stack above the ceiling or a rail that is not at the bottom', () => {
		const high = [box('a', 0, 0, 0, 60, 40, 120), box('b', 0, 0, 120, 60, 40, 120)];
		expect(() => restack(high, container)).toThrow('OUT_OF_BOUNDS');
		const rail = box('r', 0, 0, 0, 60, 40, 100, 'RACK');
		expect(() => restack([box('a', 0, 0), rail], container)).toThrow('RACK_STACKED');
		expect(() => restack([rail, box('a', 0, 0)], container)).toThrow('RACK_STACKED');
		expect(restack([rail], container)).toEqual([{ id: 'r', posZCm: 0 }]);
	});
});

describe('door wall', () => {
	// 300 × 200 floor, door on the front (y = 200): the strip y 190–200 stays clear.
	const withDoor = { ...container, doorSide: 'FRONT' as const };

	it('has no wall view', () => {
		expect(storageWalls('FRONT')).toEqual(['BACK', 'LEFT', 'RIGHT']);
		expect(storageWalls('LEFT')).toEqual(['BACK', 'RIGHT', 'FRONT']);
	});

	it('refuses units in front of the door, on the floor or stacked', () => {
		expect(placementProblem(box('a', 0, 150), [], withDoor)).toBeNull();
		expect(placementProblem(box('a', 0, 151), [], withDoor)).toBe('BLOCKS_DOOR');
		expect(placementProblem(box('a', 0, 160), [], container)).toBeNull();
		const left = { ...container, doorSide: 'LEFT' as const };
		expect(placementProblem(box('a', 5, 0), [], left)).toBe('BLOCKS_DOOR');
		expect(placementProblem(box('a', 10, 0), [], left)).toBeNull();
	});

	it('snaps to the edge of the door strip instead of the door wall', () => {
		expect(snapFloorPosition(box('a', 100, 155), [], withDoor)).toEqual({
			posXCm: 100,
			posYCm: 150
		});
		expect(snapFloorPosition(box('a', 100, 400), [], withDoor).posYCm).toBe(150);
	});

	it('keeps free spots and quarter turns clear of the door', () => {
		const row = [0, 60, 120, 180, 240].map((x, i) => box(`r${i}`, x, 150));
		const spot = freeFloorSpot(box('a', 0, 0), row, withDoor);
		expect(placementProblem({ ...box('a', 0, 0), ...spot }, row, withDoor)).toBeNull();
		const turned = quarterTurn(box('a', 0, 160, 0, 120, 30), withDoor);
		expect(turned.posYCm + turned.depthCm).toBeLessThanOrEqual(190);
	});
});

describe('wall drag', () => {
	// 300 × 200 × 200 container.
	it('turns a move along a wall into a floor offset', () => {
		expect(alongWall('BACK', 30)).toEqual({ dx: 30, dy: 0 });
		expect(alongWall('FRONT', 30)).toEqual({ dx: -30, dy: 0 });
		expect(alongWall('LEFT', 30)).toEqual({ dx: 0, dy: -30 });
		expect(alongWall('RIGHT', 30)).toEqual({ dx: 0, dy: 30 });
	});

	it('carries the units resting on the dragged one, not those below or beside', () => {
		const floor = box('f', 0, 0);
		const middle = box('m', 0, 0, 40);
		const top = box('t', 10, 0, 80);
		const beside = box('b', 100, 0);
		const all = [floor, middle, top, beside];
		expect(carriedUnits(middle, all).map((unit) => unit.id)).toEqual(['m', 't']);
		expect(carriedUnits(floor, all).map((unit) => unit.id)).toEqual(['f', 'm', 't']);
	});

	it('slides along a side wall and keeps the distance from it', () => {
		// Against the right wall (x = 240..300), y 50..90: right means towards the front (y grows).
		const unit = box('a', 240, 50);
		const move = wallMove('RIGHT', [unit], [unit], container, 35, 0);
		expect(move.units[0]).toMatchObject({ posXCm: 240, posYCm: 85, posZCm: 0 });
		expect(move.shift).toEqual({ along: 35, up: 0 });
		expect(move.problem).toBeNull();
		const left = box('l', 0, 50);
		expect(wallMove('LEFT', [left], [left], container, 35, 0).units[0]).toMatchObject({
			posXCm: 0,
			posYCm: 15
		});
	});

	it('lands on the surface nearest to the drop, or says why it cannot', () => {
		const a = box('a', 0, 0);
		const b = box('b', 100, 0);
		const lifted = wallMove('BACK', [a], [a, b], container, 100, 45);
		expect(lifted.units[0]).toMatchObject({ posXCm: 100, posZCm: 40 });
		expect(lifted.problem).toBeNull();
		expect(wallMove('BACK', [a], [a, b], container, 100, 5).problem).toBe('OVERLAP');
		const onTop = box('c', 100, 0, 40);
		// Kept at the same height: from the top of b onto the top of a. Lowered: a is in the way.
		expect(wallMove('BACK', [onTop], [a, b, onTop], container, -100, 0).units[0]).toMatchObject({
			posXCm: 0,
			posZCm: 40
		});
		expect(wallMove('BACK', [onTop], [a, b, onTop], container, -100, -40).problem).toBe('OVERLAP');
	});

	it('stops at the door strip', () => {
		const unit = box('a', 240, 100);
		const move = wallMove('RIGHT', [unit], [unit], { ...container, doorSide: 'FRONT' }, 200, 0);
		expect(move.units[0].posYCm).toBe(150);
		expect(move.problem).toBeNull();
	});
});

describe('alignmentGuides', () => {
	it('draws one line per shared edge or centre, across both units', () => {
		const b = box('b', 100, 0);
		expect(alignmentGuides(box('a', 100, 120), [b])).toEqual([
			{ axis: 'x', at: 100, from: 0, to: 160 },
			{ axis: 'x', at: 130, from: 0, to: 160 },
			{ axis: 'x', at: 160, from: 0, to: 160 }
		]);
		expect(alignmentGuides(box('a', 115, 120, 0, 30), [b])).toEqual([
			{ axis: 'x', at: 130, from: 0, to: 160 }
		]);
		expect(alignmentGuides(box('a', 200, 0), [b, box('c', 0, 0)])).toEqual([
			{ axis: 'y', at: 0, from: 0, to: 260 },
			{ axis: 'y', at: 20, from: 0, to: 260 },
			{ axis: 'y', at: 40, from: 0, to: 260 }
		]);
	});

	it('ignores units at another height and units out of line', () => {
		expect(alignmentGuides(box('a', 100, 120), [box('b', 100, 0, 100)])).toEqual([]);
		expect(alignmentGuides(box('a', 103, 120), [box('b', 100, 0)])).toEqual([]);
	});
});
