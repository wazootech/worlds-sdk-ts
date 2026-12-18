import { buildSearchResultId } from "@wazootech/worlds-sdk/search-index";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { VectorSearchIndex } from "@/cloudflare/search-index/vector-search/vector-search-index.ts";

/** PAGE_SIZE is how many chunk rows one read lists, and how many vector ids one delete sends. */
export const PAGE_SIZE = 500;

interface ChunkRow {
  chunk_id: number;
  subject: string;
  predicate: string;
  graph: string;
  value: string;
}

/**
 * listWorldVectorIds lists the vector id of every chunk row of a world, or of the whole database when worldId is
 * undefined (a single-world database has no world_id column). Vector ids derive from chunk content, so this must run
 * before anything deletes the rows (worlds-cloudflare#165).
 */
export async function listWorldVectorIds(
  connection: Pick<D1ConnectionDriver, "execute">,
  worldId: string | undefined,
): Promise<string[]> {
  const ids: string[] = [];
  let after = -1;
  for (;;) {
    const { rows } = await connection.execute<ChunkRow>({
      sql: `SELECT chunk_id, subject, predicate, graph, value FROM chunks WHERE chunk_id > ?${
        worldId ? " AND world_id = ?" : ""
      } ORDER BY chunk_id LIMIT ${PAGE_SIZE}`,
      args: worldId ? [after, worldId] : [after],
    });
    for (const row of rows) {
      const { subject, predicate, graph, value } = row;
      ids.push(
        await buildSearchResultId({ subject, predicate, graph, text: value }),
      );
    }
    if (rows.length < PAGE_SIZE) return ids;
    after = Number(rows.at(-1)!.chunk_id);
  }
}

/** deleteVectorIds deletes vectors by id in pages, since Vectorize caps how many ids one call may name. */
export async function deleteVectorIds(
  index: VectorSearchIndex,
  ids: readonly string[],
): Promise<void> {
  for (let at = 0; at < ids.length; at += PAGE_SIZE) {
    await index.deleteByIds(ids.slice(at, at + PAGE_SIZE));
  }
}
