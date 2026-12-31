import assert from "node:assert/strict";
import type { BilledConnection } from "@/cloudflare/rdfjs-store/billed-connection-test-helper.ts";
import { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import { D1_WORLD_INDEXES } from "@/cloudflare/schema/d1-world-indexes.ts";

/** Layout describes the indexes and world isolation for a run. */
export type Layout = "standalone" | "shared" | "indexed";

/** groups gives each requested subject its number of facts, including misses. */
export const groups = {
  uniform: Array<number>(40).fill(600),
  uneven: [...Array<number>(299).fill(1), 1001],
  sparse: Array.from({ length: 2670 }, (_, i) =>
    (i + 1) % 890 === 0 ? 1001 : 0,
  ),
};

/** fixture seeds deterministic IDs so SQLite visits the same rows on each run.
 * All setup and writes happen before measuring any read.
 */
export async function fixture(connection: BilledConnection, layout: Layout) {
  const worldId = layout === "standalone" ? undefined : "a";
  const store = new D1RdfjsStore({ connection, worldId });
  await store.ensureSchema();
  if (layout === "shared") {
    for (const ddl of D1_WORLD_INDEXES) {
      const name = /idx_\w+/.exec(ddl)![0];
      await connection.execute({ sql: `DROP INDEX ${name}` });
    }
    connection.worldIndexed = false;
  }
  assert.equal(await store.readsNarrowly(), layout === "indexed");
  const columns = `quads(quad_id,${worldId ? "world_id," : ""}s,s_type,p,o,o_type,g,g_type)`;
  const insert = (source: string, args: string[] = []) =>
    connection.execute({
      sql: `INSERT INTO ${columns}
 SELECT printf('%s-%08d',p,i),${worldId ? "'a'," : ""}s,'NamedNode',p,o,'NamedNode',g,
 CASE WHEN g='' THEN 'DefaultGraph' ELSE 'NamedNode' END FROM (${source})`,
      args,
    });
  const series = (size: number) =>
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i+1<${size})`;
  await insert(`${series(8000)}
 SELECT i,'urn:u'||i s,'urn:type' p,'urn:type'||(i%8) o,'' g FROM n`);
  for (const [p, o] of [
    ["name", "'urn:n'||i"],
    ["team", "'urn:t'||(i%50)"],
    ["next", "'urn:u'||(i+1)"],
  ]) {
    await insert(
      `${series(1000)} SELECT i,'urn:u'||i s,'urn:${p}' p,${o} o,'' g FROM n`,
    );
  }
  for (const size of [999, 1000, 1001]) {
    await insert(
      `${series(size)} SELECT i,'urn:u'||i s,'urn:page${size}' p,'urn:v'||i o,'urn:g' g FROM n`,
    );
  }
  for (const [name, sizes] of Object.entries(groups)) {
    await insert(
      `WITH RECURSIVE facts(term,n,leftover) AS (
 SELECT key,0,value FROM json_each(?) WHERE value>0
 UNION ALL SELECT term,n+1,leftover-1 FROM facts WHERE leftover>1)
 SELECT term*10000+n i,'urn:s'||term s,? p,'urn:v'||n o,'' g FROM facts`,
      [JSON.stringify(sizes), "urn:" + name],
    );
  }
  if (worldId) {
    // Overlap subjects and predicates, but keep the other world's objects distinct.
    await connection.execute({
      sql: `INSERT INTO ${columns}
 SELECT quad_id,'b',s,s_type,p,'urn:other:'||o,o_type,g,g_type FROM quads WHERE world_id='a'`,
    });
  }
  return store;
}
