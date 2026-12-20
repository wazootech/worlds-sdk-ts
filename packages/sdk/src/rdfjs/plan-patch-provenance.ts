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
} from "./rdfjs-quad-store-provenance.ts";
import { rememberQuadIds, storedIds } from "./stored-quad-ids.ts";

/** PlannedProvenance is what one commit will record, worked out before it writes. */
export interface PlannedProvenance extends RecordedProvenance {
  /** records are the commit's provenance records, oldest first. */
  records: ProvenanceRecord[];
}

/**
 * planPatchProvenance works out the records recordPatchProvenance makes for
 * `patch` against what `store` holds now, without recording them, so a write
 * that fails leaves none. Run it in the commit's turn: what a commit changes
 * depends on the one before it.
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
  const provenanceStore = new InMemoryProvenanceStore();
  const recorded = await recordPatchProvenance({
    provenanceStore,
    patch,
    context,
    priorQuads,
    existingQuadIds,
    quadIdOf,
  });
  return { ...recorded, records: await provenanceStore.list() };
}
