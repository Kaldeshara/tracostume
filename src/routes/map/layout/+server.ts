import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { requireCapability } from '#lib/server/auth.ts';
import { prisma } from '#lib/server/db.ts';
import { getDefaultContainer } from '#lib/server/boxes.ts';
import { canEditLayout } from '#lib/roles.ts';
import { DEFAULT_CONTAINER, placementProblem, resolveUnit, type Placed } from '#lib/map.ts';

// Every geometry change made on the container map (move, stack move, turn, size, put on top,
// restack, undo): the new positions are checked against the whole layout with the same rules as
// the page, then saved together. Moving a unit never moves pieces, so no Movement is written.

const cm = z.number().int().min(0).max(100000);
const size = z.number().int().min(1).max(100000);

const schema = z.object({
	units: z
		.array(
			z.object({
				id: z.string().min(1),
				posXCm: cm,
				posYCm: cm,
				posZCm: cm,
				widthCm: size,
				depthCm: size,
				heightCm: size
			})
		)
		.min(1)
		.max(200),
	/** Unit id → the updatedAt the page last saw, to tell it when someone else changed a unit. */
	seen: z.record(z.string(), z.string()).default({})
});

const select = {
	id: true,
	kind: true,
	posXCm: true,
	posYCm: true,
	posZCm: true,
	widthCm: true,
	depthCm: true,
	heightCm: true,
	updatedAt: true
} as const;

export const PUT: RequestHandler = async (event) => {
	requireCapability(event, canEditLayout);
	const parsed = schema.safeParse(await event.request.json().catch(() => null));
	if (!parsed.success) error(400, 'Invalid layout data');
	const changes = new Map(parsed.data.units.map((unit) => [unit.id, unit]));

	const container = await getDefaultContainer();
	const size = {
		...(container.widthCm != null && container.depthCm != null && container.heightCm != null
			? { widthCm: container.widthCm, depthCm: container.depthCm, heightCm: container.heightCm }
			: DEFAULT_CONTAINER),
		doorSide: container.doorSide
	};

	return prisma.$transaction(async (tx) => {
		const boxes = await tx.box.findMany({ select });
		const byId = new Map(boxes.map((box) => [box.id, box]));
		for (const id of changes.keys()) if (!byId.has(id)) error(404, 'Unknown storage unit');

		const layout: Placed[] = [];
		for (const box of boxes) {
			const unit = resolveUnit({ ...box, ...changes.get(box.id) });
			if (unit) layout.push(unit);
		}
		for (const id of changes.keys()) {
			const unit = layout.find((other) => other.id === id)!;
			const problem = placementProblem(unit, layout, size);
			if (problem) return json({ problem, id }, { status: 409 });
		}

		const stale = [...changes.keys()].some((id) => {
			const seen = parsed.data.seen[id];
			return seen != null && byId.get(id)!.updatedAt.getTime() > new Date(seen).getTime();
		});
		const saved = [];
		for (const { id, ...geometry } of changes.values()) {
			saved.push(await tx.box.update({ where: { id }, data: geometry, select }));
		}
		return json({
			stale,
			boxes: saved.map((box) => ({ ...box, updatedAt: box.updatedAt.toISOString() }))
		});
	});
};
