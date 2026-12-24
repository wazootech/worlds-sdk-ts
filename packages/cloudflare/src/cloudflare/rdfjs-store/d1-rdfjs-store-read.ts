import type * as rdfjs from "@rdfjs/types";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { buildCountQuadsQuery } from "@/cloudflare/quad-store/d1-quad-query-builder.ts";
import { matchD1StoredPages } from "./match-d1-pages.ts";

/** COUNT_PAGE is how many quads a count reads at a time. */
const COUNT_PAGE = 1000;

/** collectQuads drains a quad stream into an array. */
export async function collectQuads(
  stream: rdfjs.Stream<rdfjs.Quad>,
): Promise<rdfjs.Quad[]> {
  const quads: rdfjs.Quad[] = [];
  await new Promise<void>((resolve, reject) => {
    stream.on("data", (quad: rdfjs.Quad) => quads.push(quad));
    stream.on("end", () => resolve());
    stream.on("error", reject);
  });
  return quads;
}

/** countD1Matches returns the number of quads matching the pattern. */
export async function countD1Matches(
  connection: D1ConnectionDriver,
  worldId: string | undefined,
  subject?: rdfjs.Term | null,
  predicate?: rdfjs.Term | null,
  object?: rdfjs.Term | null,
  graph?: rdfjs.Term | null,
): Promise<number> {
  if (worldId && connection.worldIndexed && subject && object) {
    // No index has both for one world, and few quads have, so look for them.
    let count = 0;
    const page = [connection, COUNT_PAGE, worldId] as const;
    for await (const _ of matchD1StoredPages(
      ...page,
      subject,
      predicate,
      object,
      graph,
    )) {
      count++;
    }
    return count;
  }
  const { sql, args } = buildCountQuadsQuery(
    {
      subject: subject ?? null,
      predicate: predicate ?? null,
      object: object ?? null,
      graph: graph ?? null,
    },
    worldId,
    connection.worldIndexed,
  );
  const result = await connection.execute<{ count: number }>({
    sql,
    args,
  });
  return Number(result.rows[0]?.count ?? 0);
}

/** PatchingQuadStore is the slice of the store removeMatchedQuads drives. */
export interface PatchingQuadStore {
  getQuads(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
    graph?: rdfjs.Term | null,
  ): Promise<rdfjs.Quad[]>;
  applyPatch(patch: {
    insertions: rdfjs.Quad[];
    deletions: rdfjs.Quad[];
  }): Promise<void>;
}

/** removeMatchedQuads deletes every matching quad in one patch and yields the removed quads. */
export async function* removeMatchedQuads(
  store: PatchingQuadStore,
  subject?: rdfjs.Term | null,
  predicate?: rdfjs.Term | null,
  object?: rdfjs.Term | null,
  graph?: rdfjs.Term | null,
): AsyncGenerator<rdfjs.Quad> {
  const matches = await store.getQuads(subject, predicate, object, graph);
  if (matches.length > 0) {
    await store.applyPatch({ insertions: [], deletions: matches });
    for (const quad of matches) {
      yield quad;
    }
  }
}
