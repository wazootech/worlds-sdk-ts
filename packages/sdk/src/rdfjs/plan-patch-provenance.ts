import type * as rdfjs from "@rdfjs/types";
import type {
  Patch,
  ProvenanceRecord,
  TransactionContext,
} from "@/client/quad-store/mod.ts";
import { InMemoryProvenanceStore } from "@/client/quad-store/mod.ts";
import type { RdfjsStoreLike } from "@/client/quad-store/rdfjs-store-like.ts";
import {
  collectAllQuads,
  type RecordedProvenance,
  recordPatchProvenance,
  type RecordPatchProvenanceOptions,
  safeHashQuad,
} from "./rdfjs-quad-store-provenance.ts";
import { rememberQuadIds, storedIds } from "./stored-quad-ids.ts";

/** PlannedProvenance is what one commit will record, worked out before it writes. */
export interface PlannedProvenance extends RecordedProvenance {
  /** records are the commit's provenance records, oldest first. */
  records: ProvenanceRecord[];
}

/**
 * planPatchProvenance works out the records recordPatchProvenance makes for
 * `patch` against what `store` holds now, without recording them. A durable
 * store writes them in the same transaction as the quads, so a failed commit
 * leaves none. Run it in the commit's turn: what a commit changes depends on
 * the one before it.
 */
export async function planPatchProvenance(
  store: RdfjsStoreLike,
  patch: Patch,
  context?: TransactionContext,
): Promise<PlannedProvenance> {
  const replacing = context?.importMode === "replace";
  const quadIdOf = rememberQuadIds();
  const priorQuads = replacing ? await collectAllQuads(store) : [];
  const touched = [...patch.insertions, ...patch.deletions];
  const existingQuadIds = replacing
    ? new Set(priorQuads.map(quadIdOf).filter((id) => id !== null))
    : await storedIds(store, touched, quadIdOf);
  return await planAgainst({
    patch,
    context,
    priorQuads,
    existingQuadIds,
    quadIdOf,
  });
}

/**
 * planStoredProvenance is planPatchProvenance for a store that read what the
 * commit touches itself, in the commit's own transaction: `stored` is every
 * stored quad for a replace import, else the patch's quads that are stored. It
 * waits on nothing but itself, so an IndexedDB transaction stays open over it.
 *
 * `lastRecordedAt` is the time of the world's newest record. No record gets an
 * earlier one, so times never go back when the writers' clocks disagree.
 */
export async function planStoredProvenance(
  stored: readonly rdfjs.Quad[],
  patch: Patch,
  context?: TransactionContext,
  lastRecordedAt = "",
): Promise<PlannedProvenance> {
  const ids = stored.map(safeHashQuad).filter((id) => id !== null);
  const priorQuads = context?.importMode === "replace" ? [...stored] : [];
  const existingQuadIds = new Set(ids);
  const plan = await planAgainst({
    patch,
    context,
    priorQuads,
    existingQuadIds,
  });
  const records = plan.records.map((record) =>
    record.recordedAt < lastRecordedAt
      ? { ...record, recordedAt: lastRecordedAt }
      : record,
  );
  return { ...plan, records };
}

/** planAgainst collects the records recordPatchProvenance makes. */
async function planAgainst(
  options: Omit<RecordPatchProvenanceOptions, "provenanceStore">,
): Promise<PlannedProvenance> {
  const provenanceStore = new InMemoryProvenanceStore();
  const recorded = await recordPatchProvenance({ ...options, provenanceStore });
  return { ...recorded, records: await provenanceStore.list() };
}
