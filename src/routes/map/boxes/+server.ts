import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import type { BoxKind } from '../../../generated/prisma/enums';
import { requireCapability } from '#lib/server/auth.ts';
import { canEditLayout } from '#lib/roles.ts';
import { prisma } from '#lib/server/db.ts';
import { getDefaultContainer } from '#lib/server/boxes.ts';
import { generateBoxCode } from '#lib/server/codes.ts';
import { kindLabel } from '#lib/format.ts';
import {
	BOX_KINDS,
	DEFAULT_CONTAINER,
	freeFloorSpot,
	freeStackSpot,
	KIND_DEFAULTS,
	nextUnitLabel,
	placementProblem,
	resolveUnit,
	type Placed
} from '#lib/map.ts';

const cm = z.number().int().min(0).max(100000);
const size = z.number().int().min(1).max(100000);

// Creates a storage unit from the container map. Only the kind is needed: sizes come from the
// kind, the position is the first free floor spot (else the top of a stack with room), and the
// name is "<kind> <n>". A given position is checked against the layout.
const schema = z.object({
	kind: z.enum(BOX_KINDS as [BoxKind, ...BoxKind[]]),
	label: z.string().trim().min(1).max(200).optional(),
	posXCm: cm.optional(),
	posYCm: cm.optional(),
	posZCm: cm.optional(),
	widthCm: size.optional(),
	depthCm: size.optional(),
	heightCm: size.optional()
});

export const POST: RequestHandler = async (event) => {
	requireCapability(event, canEditLayout);
	const parsed = schema.safeParse(await event.request.json().catch(() => null));
	if (!parsed.success) error(400, 'Invalid box data');
	const body = parsed.data;

	const container = await getDefaultContainer();
	const containerSize = {
		...(container.widthCm != null && container.depthCm != null && container.heightCm != null
			? { widthCm: container.widthCm, depthCm: container.depthCm, heightCm: container.heightCm }
			: DEFAULT_CONTAINER),
		doorSide: container.doorSide
	};
	const existing = await prisma.box.findMany({
		select: {
			id: true,
			label: true,
			kind: true,
			posXCm: true,
			posYCm: true,
			posZCm: true,
			widthCm: true,
			depthCm: true,
			heightCm: true
		}
	});
	const layout = existing
		.map(resolveUnit)
		.filter((unit): unit is Placed & (typeof existing)[number] => unit != null);

	const sizes = {
		widthCm: body.widthCm ?? KIND_DEFAULTS[body.kind].widthCm,
		depthCm: body.depthCm ?? KIND_DEFAULTS[body.kind].depthCm,
		heightCm: body.heightCm ?? KIND_DEFAULTS[body.kind].heightCm
	};
	const draft = { id: '\u0000new', kind: body.kind, ...sizes };

	let position: { posXCm: number; posYCm: number; posZCm: number };
	if (body.posXCm != null && body.posYCm != null) {
		position = { posXCm: body.posXCm, posYCm: body.posYCm, posZCm: body.posZCm ?? 0 };
		const problem = placementProblem({ ...draft, ...position }, layout, containerSize);
		if (problem) return json({ problem }, { status: 409 });
	} else {
		const floor = { ...freeFloorSpot(draft, layout, containerSize), posZCm: 0 };
		if (!placementProblem({ ...draft, ...floor }, layout, containerSize)) position = floor;
		else {
			const top = freeStackSpot(draft, layout, containerSize);
			if (!top) return json({ problem: 'FULL' }, { status: 409 });
			position = top;
		}
	}

	const label =
		body.label ??
		nextUnitLabel(
			kindLabel(body.kind),
			existing.map((box) => box.label)
		);
	const box = await prisma.box.create({
		data: {
			...sizes,
			...position,
			label,
			kind: body.kind,
			code: await generateBoxCode(),
			containerId: container.id
		},
		select: {
			id: true,
			code: true,
			label: true,
			shelf: true,
			kind: true,
			posXCm: true,
			posYCm: true,
			posZCm: true,
			widthCm: true,
			depthCm: true,
			heightCm: true,
			updatedAt: true
		}
	});
	return json({ ...box, updatedAt: box.updatedAt.toISOString(), itemCount: 0 });
};
