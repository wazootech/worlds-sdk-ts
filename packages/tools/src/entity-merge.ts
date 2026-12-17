import { normalizeName } from "./entity-similarity.ts";
import type { EntityStore } from "./entity-types.ts";

/**
 * Folds `sourceId` into `targetId`. The target keeps its ID, name and class
 * and gains the source's aliases (its name among them), sessions, and any
 * embedding, class or metadata it lacks. The source is then deleted, and a
 * link from the source ID to the target ID keeps old references resolvable.
 * Returns the ID that remains: `targetId`.
 */
export async function mergeEntities(
  store: EntityStore,
  sourceId: string,
  targetId: string,
  exactMatchIri: string,
): Promise<string> {
  if (sourceId === targetId) return targetId;
  const source = await store.get(sourceId);
  const target = await store.get(targetId);
  if (!source || !target) {
    throw new Error(
      `merge requires both entities to exist: ${sourceId}, ${targetId}`,
    );
  }
  if (!store.delete) {
    throw new Error("merge requires an EntityStore that can delete entities");
  }
  for (const [alias, urn] of source.aliases) {
    if (!target.aliases.has(alias)) target.aliases.set(alias, urn);
  }
  const sourceName = normalizeName(source.name);
  if (!target.aliases.has(sourceName)) target.aliases.set(sourceName, sourceId);
  for (const session of source.sessions) target.sessions.add(session);
  target.embedding ??= source.embedding;
  target.classIri ??= source.classIri;
  target.metadata ??= source.metadata;

  // Write the survivor before deleting, so a failure part way loses nothing.
  await store.put(target);
  await store.recordLink?.(targetId, sourceId, exactMatchIri);
  await store.delete(sourceId);
  return targetId;
}
