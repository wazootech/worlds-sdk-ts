import type { CloudflareSearchIndexOptions } from "./cloudflare-search-index-options.ts";
import type { VectorSearchHit } from "./vector-search/mod.ts";

/**
 * keepStoredHits drops the hits whose fact D1 no longer stores. The vector of a
 * deleted fact stays in the index until cleanup removes it, and the index can
 * still return it for a while after that.
 *
 * Most texts are one whole object, which one index lookup finds. Only a piece of
 * a long text, or a deleted one, has to be compared with the chunks of the other
 * facts that share its subject, predicate and graph.
 */
export async function keepStoredHits(
  {
    connection,
    worldId,
  }: Pick<CloudflareSearchIndexOptions, "connection" | "worldId">,
  hits: VectorSearchHit[],
): Promise<VectorSearchHit[]> {
  if (hits.length === 0) return [];
  const facts = hits.map(({ metadata }) => [
    metadata?.subject,
    metadata?.predicate,
    metadata?.graph,
    metadata?.value,
  ]);
  // Only a text fact has chunks, so a number that looks the same does not count.
  const storedChunk = `
    SELECT 1 FROM quads INDEXED BY idx_quads_spog
    CROSS JOIN chunks ON chunks.quad_id = quads.quad_id${
      worldId ? " AND chunks.world_id = quads.world_id" : ""
    }
    WHERE quads.s = hit.value ->> 0 AND quads.p = hit.value ->> 1
      AND quads.g = hit.value ->> 2 AND chunks.value = hit.value ->> 3${
        worldId ? " AND quads.world_id = ?2" : ""
      }`;
  const { rows } = await connection.execute<{ position: number }>({
    sql: `
      SELECT hit.key AS position FROM json_each(?1) AS hit
      WHERE EXISTS (${storedChunk} AND quads.o = hit.value ->> 3)
        OR EXISTS (${storedChunk})`,
    args: [JSON.stringify(facts), ...(worldId ? [worldId] : [])],
  });
  const stored = new Set(rows.map(({ position }) => Number(position)));
  return hits.filter((_, position) => stored.has(position));
}
