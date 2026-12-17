import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import type { BoxKind } from '../../../../generated/prisma/enums';
import { requireCapability } from '#lib/server/auth.ts';
import { canEditLayout, canRemoveUnit } from '#lib/roles.ts';
import { prisma } from '#lib/server/db.ts';
import { BOX_KINDS } from '#lib/map.ts';

// Name and kind of a storage unit, edited on the container map, or taking it off the map.
// Positions and sizes go through PUT /map/layout, which checks the layout rules.
const schema = z
	.object({
		label: z.string().trim().min(1).max(200),
		kind: z.enum(BOX_KINDS as [BoxKind, ...BoxKind[]]),
		unplace: z.literal(true)
	})
	.partial();

export const PUT: RequestHandler = async (event) => {
	requireCapability(event, canEditLayout);
	const parsed = schema.safeParse(await event.request.json().catch(() => null));
	if (!parsed.success) error(400, 'Invalid box data');

	const box = await prisma.box.findUnique({ where: { id: event.params.id }, select: { id: true } });
	if (!box) error(404);

	const { unplace, ...data } = parsed.data;
	const updated = await prisma.box.update({
		where: { id: box.id },
		data: unplace ? { ...data, posXCm: null, posYCm: null, posZCm: null } : data,
		select: { updatedAt: true }
	});
	return json({ ok: true, updatedAt: updated.updatedAt.toISOString() });
};

export const DELETE: RequestHandler = async (event) => {
	requireCapability(event, canRemoveUnit);
	const count = await prisma.item.count({ where: { boxId: event.params.id } });
	if (count > 0) return json({ count }, { status: 409 });
	await prisma.box.delete({ where: { id: event.params.id } });
	return json({ ok: true });
};
