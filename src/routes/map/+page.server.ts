import type { PageServerLoad } from './$types';
import { prisma } from '#lib/server/db.ts';
import { getDefaultContainer } from '#lib/server/boxes.ts';
import { canEditLayout, canRemoveUnit } from '#lib/roles.ts';
import { DEFAULT_CONTAINER } from '#lib/map.ts';

export const load: PageServerLoad = async ({ url, locals, depends }) => {
	depends('app:map');
	const [container, boxes] = await Promise.all([
		getDefaultContainer(),
		prisma.box.findMany({
			orderBy: [{ label: 'asc' }],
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
				updatedAt: true,
				_count: { select: { items: true } }
			}
		})
	]);

	// ?items=a,b,c highlights the units holding those pieces ("Where is it?"); the others are
	// counted as lent or not stored.
	const itemIds = (url.searchParams.get('items') ?? '').split(',').filter(Boolean).slice(0, 500);
	const highlighted: Record<string, number> = {};
	const notShown = { lent: 0, unstored: 0 };
	if (itemIds.length) {
		const items = await prisma.item.findMany({
			where: { id: { in: itemIds } },
			select: {
				boxId: true,
				loans: { where: { returnedAt: null }, select: { id: true }, take: 1 }
			}
		});
		for (const item of items) {
			if (item.boxId) highlighted[item.boxId] = (highlighted[item.boxId] ?? 0) + 1;
			else if (item.loans.length) notShown.lent++;
			else notShown.unstored++;
		}
	}

	const measured =
		container.widthCm != null && container.depthCm != null && container.heightCm != null;
	return {
		container: {
			name: container.name,
			doorSide: container.doorSide,
			...(measured
				? {
						widthCm: container.widthCm!,
						depthCm: container.depthCm!,
						heightCm: container.heightCm!
					}
				: DEFAULT_CONTAINER)
		},
		measured,
		boxes: boxes.map(({ _count, updatedAt, ...box }) => ({
			...box,
			updatedAt: updatedAt.toISOString(),
			itemCount: _count.items
		})),
		highlighted,
		notShown,
		initialBoxId: url.searchParams.get('box'),
		editable: canEditLayout(locals.user?.role),
		removable: canRemoveUnit(locals.user?.role)
	};
};
