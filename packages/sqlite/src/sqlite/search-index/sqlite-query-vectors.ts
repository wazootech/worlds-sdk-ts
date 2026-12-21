import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import type { SqliteQueryVector } from "./sqlite-search-query-builder.ts";
import type { SqliteVectorSpace } from "./sqlite-vector-tables.ts";

/**
 * selectVectorSpaces picks the spaces a search uses: every model in
 * `request.models`, else `request.model`, else the store's first model. A
 * repeated model is searched once, so it never counts twice in fusion. A
 * model the store does not have is a RangeError, so a typo never silently
 * searches nothing.
 */
export function selectVectorSpaces(
  spaces: readonly SqliteVectorSpace[],
  request: SearchRequest,
): SqliteVectorSpace[] {
  const wanted =
    request.models ?? (request.model ? [request.model] : undefined);
  if (!wanted) return spaces.slice(0, 1);
  return [...new Set(wanted)].map((modelId) => {
    const space = spaces.find((candidate) => candidate.modelId === modelId);
    if (!space) {
      const known = spaces.map((candidate) => candidate.modelId).join(", ");
      throw new RangeError(
        `unknown embedding model ${modelId}; this store has: ${known || "none"}`,
      );
    }
    return space;
  });
}

/**
 * embedQueryVectors embeds the query once per space. A space whose model
 * fails, or returns the wrong width, is left out with a warning, so search
 * degrades to the spaces and keyword index that still work.
 */
export async function embedQueryVectors(
  spaces: readonly SqliteVectorSpace[],
  query: string,
): Promise<SqliteQueryVector[]> {
  const embedded = await Promise.all(
    spaces.map(async (space): Promise<SqliteQueryVector | undefined> => {
      try {
        const [vector] = await space.service.embed([query]);
        if (vector?.length !== space.dimensions) {
          throw new Error(
            `query embedding length ${vector?.length} does not match vectorDimensions ${space.dimensions}`,
          );
        }
        return {
          modelId: space.modelId,
          table: space.table,
          vectorJson: JSON.stringify(Array.from(vector)),
        };
      } catch (error) {
        console.warn(
          `[Search Warning] Embedding model ${space.modelId} failed; searching without it. Reason: ${
            (error as Error).message
          }`,
        );
        return undefined;
      }
    }),
  );
  return embedded.filter((vector) => vector !== undefined);
}
