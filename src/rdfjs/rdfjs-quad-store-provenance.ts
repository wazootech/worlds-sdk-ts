import type * as rdfjs from "@rdfjs/types";
import type {
  Patch,
  ProvenanceStore,
  TransactionContext,
} from "@/client/quad-store/mod.ts";
import { hashQuad } from "@/client/quad-store/mod.ts";

/**
 * recordPatchProvenance records sidecar provenance for one applied patch:
 * removal tombstones for deletions and prior quads, write records for
 * insertions, and supersedesQuadId links when an inserted quad occupies the
 * same subject/predicate/graph position as a removed one. Durable backends and
 * custom commit handlers (for example SPARQL update commits) can call this
 * directly so patch-driven removals are recorded too.
 *
 * With `existingQuadIds`, only real changes are recorded, as every durable
 * backend does: a quad already stored gets no write record, a deletion of a
 * quad that is not stored gets no remove record, and a quad both deleted and
 * inserted gets neither.
 *
 * Every record of one call shares one commit ID.
 */
export async function recordPatchProvenance(
  options: RecordPatchProvenanceOptions,
): Promise<void> {
  const { provenanceStore, patch, context, priorQuads = [] } = options;
  const meta = context?.provenance;
  const existing = options.existingQuadIds;
  const inserted = new Map<string, rdfjs.Quad>();
  for (const quad of patch.insertions) {
    const quadId = safeHashQuad(quad);
    if (quadId !== null) inserted.set(quadId, quad);
  }
  const removed = new Map<string, rdfjs.Quad>();
  for (const quad of [...patch.deletions, ...priorQuads]) {
    const quadId = safeHashQuad(quad);
    if (quadId === null || inserted.has(quadId)) continue;
    if (existing && !existing.has(quadId)) continue;
    removed.set(quadId, quad);
  }
  const supersededBySpog = new Map(
    [...removed].map(([quadId, quad]) => [spogKey(quad), quadId]),
  );
  const recordedAt = new Date().toISOString();
  const commitId = options.commitId ?? crypto.randomUUID();
  for (const quadId of removed.keys()) {
    await provenanceStore.record({
      quadId,
      type: "remove",
      recordedAt,
      commitId,
      ...meta,
    });
  }
  for (const [quadId, quad] of inserted) {
    if (existing?.has(quadId)) continue;
    await provenanceStore.record({
      quadId,
      type: "write",
      recordedAt,
      commitId,
      supersedesQuadId: supersededBySpog.get(spogKey(quad)),
      ...meta,
    });
  }
}

/**
 * safeHashQuad returns null instead of throwing for quads the q2 scheme
 * cannot content-address (for example a triple term in subject position);
 * those quads simply carry no provenance record rather than failing the
 * import.
 */
export function safeHashQuad(quad: rdfjs.Quad): string | null {
  try {
    return hashQuad(quad);
  } catch {
    return null;
  }
}

/**
 * RecordPatchProvenanceOptions bundles the inputs to recordPatchProvenance.
 */
export interface RecordPatchProvenanceOptions {
  provenanceStore: ProvenanceStore;
  patch: Patch;
  context?: TransactionContext;
  /** priorQuads are the quads that existed before a replace-mode wipe. */
  priorQuads?: rdfjs.Quad[];
  /**
   * existingQuadIds are the IDs, among the patch's quads, that the store held
   * before the commit. Given, only real changes are recorded; omitted, every
   * insertion and deletion is.
   */
  existingQuadIds?: ReadonlySet<string>;
  /** commitId names the commit on every record; omitted, a new one is made. */
  commitId?: string;
}

/**
 * spogKey keys a quad by subject, predicate, and graph value so a removed
 * quad can be linked as superseded by an inserted quad in the same statement
 * position. The object is deliberately excluded: a correction keeps its
 * subject and predicate and changes the object, which is exactly the
 * supersession relationship provenance should capture.
 */
function spogKey(quad: rdfjs.Quad): string {
  return [quad.subject.value, quad.predicate.value, quad.graph.value].join(
    "\u0000",
  );
}
