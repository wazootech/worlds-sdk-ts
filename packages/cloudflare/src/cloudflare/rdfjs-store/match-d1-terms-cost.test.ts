import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1_WORLD_INDEXES } from "@/cloudflare/schema/d1-world-indexes.ts";
import { BilledConnection } from "./billed-connection-test-helper.ts";
import { namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { D1RdfjsStore } from "./mod.ts";

/** MOST_QUERIES and MOST_ROWS are how many times a whole read a lookup may cost. */
const MOST_QUERIES = 4;
const MOST_ROWS = 7;

const PAGE = 100;
const LARGE = PAGE + 1;

const repeat = (sizes: number[], times: number): number[] =>
  Array.from({ length: times }, () => sizes).flat();
const ones = (length: number): number[] => repeat([1], length);
const none = (length: number): number[] => repeat([0], length);

/** lists are how many quads each term has, in order. */
const lists: Record<string, number[]> = {
  "equal terms": repeat([0.6 * PAGE], 40),
  "small terms": repeat([0.04 * PAGE], PAGE),
  "every other term": repeat([0, PAGE / 2 + 1], 20),
  "a large term last": [...ones(0.3 * PAGE - 1), LARGE],
  "a large term last, after a full page": [...ones(PAGE - 1), LARGE],
  "a large term in the middle": [...ones(PAGE / 2), LARGE, ...ones(PAGE / 2)],
  "large terms close together": repeat([...none(PAGE / 100), LARGE], 10),
  "large terms far apart": repeat([...none(0.89 * PAGE), LARGE], 3),
  "many large terms": repeat([...none(PAGE / 10), LARGE], 50),
  "large terms between small ones": repeat([...ones(PAGE / 10), LARGE], 20),
};

const openings = {
  "a database of its own": { worldId: undefined, indexed: false },
  "a shared database": { worldId: "w", indexed: false },
  "a shared database with the world indexes": { worldId: "w", indexed: true },
};

for (const [kind, { worldId, indexed }] of Object.entries(openings)) {
  for (const position of ["subject", "object"] as const) {
    test(`a lookup by ${position} costs a few whole reads at most, in ${kind}`, async () => {
      const d1 = await createTestD1();
      try {
        const connection = new BilledConnection(d1.database, indexed);
        const store = new D1RdfjsStore({
          connection,
          worldId,
          matchPageSize: PAGE,
        });
        await store.ensureSchema();
        if (!indexed) {
          for (const sql of D1_WORLD_INDEXES) {
            const name = /idx_\w+/.exec(sql)![0];
            await connection.execute({ sql: `DROP INDEX IF EXISTS ${name}` });
          }
        }
        for (const [name, sizes] of Object.entries(lists)) {
          await insert(connection, name, sizes, position, worldId);
        }
        connection.worldIndexed = indexed;

        const cost = async (stream: rdfjs.Stream<rdfjs.Quad>) => {
          connection.queries = connection.rowsRead = 0;
          const found = new Set<string>();
          await new Promise((resolve, reject) => {
            stream.on("data", ({ subject, object }: rdfjs.Quad) => {
              const quad = `${subject.value} ${object.value}`;
              assert.ok(!found.has(quad), `${quad} came twice`);
              found.add(quad);
            });
            stream.on("end", resolve);
            stream.on("error", reject);
          });
          const { queries, rowsRead: rows } = connection;
          return { found: found.size, queries, rows };
        };
        const dear: string[] = [];
        for (const [name, sizes] of Object.entries(lists)) {
          const predicate = namedNode(`urn:${name}`);
          const terms = sizes.map((_, index) => namedNode(`urn:t${index}`));
          const whole = await cost(store.match(null, predicate, null, null));
          const some = await cost(
            position === "subject"
              ? store.matchAny(terms, predicate, null, null)!
              : store.matchAny(null, predicate, terms, null)!,
          );
          assert.equal(some.found, whole.found, name);
          if (
            some.queries > MOST_QUERIES * whole.queries ||
            some.rows > MOST_ROWS * whole.rows
          ) {
            dear.push(
              `${name}: ${some.queries} queries and ${some.rows} rows, against ${whole.queries} and ${whole.rows}`,
            );
          }
        }
        assert.deepEqual(dear, []);
      } finally {
        await d1.dispose();
      }
    });
  }
}

/** insert gives term `index` as many quads as `sizes` says, with a predicate of their own. */
async function insert(
  connection: BilledConnection,
  name: string,
  sizes: number[],
  position: "subject" | "object",
  worldId: string | undefined,
): Promise<void> {
  const term = "'urn:t' || json_extract(value, '$[0]')";
  const other = "'urn:v' || json_extract(value, '$[1]')";
  const [s, o] = position === "subject" ? [term, other] : [other, term];
  const quads = sizes.flatMap((size, index) =>
    Array.from({ length: size }, (_, more) => [index, more]),
  );
  await connection.execute({
    sql: `INSERT INTO quads (quad_id${worldId ? ", world_id" : ""}, s, s_type, p, o, o_type, g, g_type)
      SELECT ? || value${worldId ? ", ?" : ""}, ${s}, 'NamedNode', ?, ${o}, 'NamedNode', '', 'DefaultGraph'
      FROM json_each(?)`,
    args: [
      name,
      ...(worldId ? [worldId] : []),
      `urn:${name}`,
      JSON.stringify(quads),
    ],
  });
}
