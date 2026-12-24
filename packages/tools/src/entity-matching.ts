import { cosineSimilarity, normalizeName } from "./entity-similarity.ts";
import type {
  EntityInput,
  EntityResolverOptions,
  StoredEntity,
} from "./entity-types.ts";
import { sameSchemaOrg } from "./worlds-entity-store-terms.ts";

export interface EntityMatch {
  entity: StoredEntity;
  score: number;
}

/** Best stored entity clearing the guards and threshold, if any. */
export function findBestMatch(
  entities: StoredEntity[],
  input: EntityInput,
  normalized: string,
  options: Required<EntityResolverOptions>,
): EntityMatch | undefined {
  let best: EntityMatch | undefined;
  for (const entity of entities) {
    if (
      input.classIri &&
      entity.classIri &&
      sameSchemaOrg(input.classIri) !== sameSchemaOrg(entity.classIri)
    ) {
      continue; // classGuard: never merge across schema classes
    }
    if (
      input.sessionId &&
      entity.sessions.size === 1 &&
      entity.sessions.has(input.sessionId)
    ) {
      continue; // sameSessionGuard: one session never holds two entities
    }

    let score: number | undefined;
    // An embedding of another width (an older embedder) falls back to names.
    if (
      input.embedding?.length &&
      input.embedding.length === entity.embedding?.length
    ) {
      score = cosineSimilarity(input.embedding, entity.embedding);
    } else {
      const a = normalized;
      const b = normalizeName(entity.name);
      score =
        a === b
          ? 1
          : a.includes(b) || b.includes(a)
            ? options.stringThreshold
            : undefined;
    }
    if (score === undefined || score < options.threshold) continue;
    if (!best || score > best.score) best = { entity, score };
  }
  return best;
}
