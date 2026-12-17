import { invalidate } from '$app/navigation';
import type { Placed, Problem } from './map';

// Saves layout changes made on the container map through PUT /map/layout, keeps the last change
// for undo, and reloads the map when another keeper changed one of the units meanwhile.

export type Geometry = Pick<
	Placed,
	'id' | 'posXCm' | 'posYCm' | 'posZCm' | 'widthCm' | 'depthCm' | 'heightCm'
>;

export type SaveResult =
	| { ok: true; boxes: (Geometry & { updatedAt: string })[] }
	| { ok: false; problem: Problem | 'FULL' | 'NETWORK' | 'FORBIDDEN' | 'UNKNOWN' };

const geometryOf = (unit: Geometry): Geometry => ({
	id: unit.id,
	posXCm: unit.posXCm,
	posYCm: unit.posYCm,
	posZCm: unit.posZCm,
	widthCm: unit.widthCm,
	depthCm: unit.depthCm,
	heightCm: unit.heightCm
});

export class MapEdits {
	saving = $state(false);
	/** The previous geometry of the units changed last, to undo it. */
	last = $state<Geometry[] | null>(null);
	/** Set when a save showed that another keeper had changed a unit; the map was reloaded. */
	staleNotice = $state(false);

	/**
	 * Saves the new geometry of `after` (`before` holds the same units as they were, for undo).
	 * `seen` gives each unit's updatedAt as last loaded.
	 */
	async save(
		before: Geometry[],
		after: Geometry[],
		seen: Record<string, string>,
		{ undoable = true } = {}
	): Promise<SaveResult> {
		this.saving = true;
		try {
			const response = await fetch('/map/layout', {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ units: after.map(geometryOf), seen })
			});
			if (response.status === 409) {
				const body = await response.json().catch(() => ({}));
				return { ok: false, problem: body.problem ?? 'UNKNOWN' };
			}
			if (response.status === 403) return { ok: false, problem: 'FORBIDDEN' };
			if (!response.ok) return { ok: false, problem: 'UNKNOWN' };
			const body = (await response.json()) as {
				stale: boolean;
				boxes: (Geometry & { updatedAt: string })[];
			};
			this.last = undoable ? before.map(geometryOf) : null;
			if (body.stale) {
				this.staleNotice = true;
				await invalidate('app:map');
			}
			return { ok: true, boxes: body.boxes };
		} catch {
			return { ok: false, problem: 'NETWORK' };
		} finally {
			this.saving = false;
		}
	}

	/** Sends the previous geometry of the last change back; it cannot be undone itself. */
	async undo(current: (id: string) => Geometry | undefined, seen: Record<string, string>) {
		const before = this.last;
		if (!before) return null;
		const now = before.map((unit) => current(unit.id)).filter((unit) => unit != null);
		const result = await this.save(now, before, seen, { undoable: false });
		if (result.ok) this.last = null;
		return result;
	}
}
