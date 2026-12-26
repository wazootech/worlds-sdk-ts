import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { BilledConnection } from "./billed-connection-test-helper.ts";
import { namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { D1RdfjsStore } from "./mod.ts";

/**
 * MOST_QUERIES and MOST_ROWS are how many times the best way a lookup may cost: a
 * read of the whole pattern, or one read for each term with many quads.
 */
const MOST_QUERIES = 5;
const MOST_ROWS = 8;

const PAGE = 100;
const graphs = {
  "a named graph": namedNode("urn:g"),
  "the default graph": DataFactory.defaultGraph(),
};

/** Case is how many quads each term has in the graph that is asked for, and in another. */
interface Case {
  here: number[];
  elsewhere: number[];
  /** unasked is how many more quads the pattern has. */
  unasked?: number;
}

const times = (length: number, size: number): number[] =>
  Array.from({ length }, () => size);

const cases: Record<string, Case> = {
  "a few terms have many quads elsewhere": {
    here: times(1.2 * PAGE, 1),
    elsewhere: times(5, 10 * PAGE),
  },
  "one term has many quads elsewhere": {
    here: [1.2 * PAGE],
    elsewhere: [50 * PAGE],
  },
  "every term has some quads elsewhere": {
    here: times(1.2 * PAGE, 1),
    elsewhere: times(1.2 * PAGE, 0.4 * PAGE),
  },
  "a term with many quads in both": {
    here: [...times(PAGE, 1), 3 * PAGE],
    elsewhere: [...times(PAGE, 0), 40 * PAGE],
  },
  "a term has as many quads elsewhere as the pattern has": {
    here: [1],
    elsewhere: [60 * PAGE],
    unasked: 60 * PAGE,
  },
  "a few terms have half as many quads elsewhere each": {
    here: [1, 1, 1],
    elsewhere: times(3, 30 * PAGE),
    unasked: 60 * PAGE,
  },
};

for (const [kind, graph] of Object.entries(graphs)) {
  for (const worldId of ["w", undefined]) {
    for (const [name, sizes] of Object.entries(cases)) {
      const where = worldId ? "a shared database" : "a database of its own";
      test(`a lookup in ${kind} costs a few whole reads at most when ${name}, in ${where}`, async () => {
        const d1 = await createTestD1();
        try {
          const connection = new BilledConnection(d1.database, true);
          const store = new D1RdfjsStore({
            connection,
            worldId,
            matchPageSize: PAGE,
          });
          await store.ensureSchema();
          for (const position of ["subject", "object"] as const) {
            const { here, elsewhere, unasked = 9 } = sizes;
            // The last term is not asked for.
            await insert(
              connection,
              [...here, unasked],
              graph.value,
              position,
              worldId,
            );
            await insert(connection, elsewhere, "urn:other", position, worldId);
          }
          connection.worldIndexed = true;

          const cost = async (stream: rdfjs.Stream<rdfjs.Quad>) => {
            connection.queries = connection.rowsRead = 0;
            const found: string[] = [];
            await new Promise((resolve, reject) => {
              stream.on("data", (quad: rdfjs.Quad) => {
                assert.equal(quad.graph.value, graph.value);
                found.push(`${quad.subject.value} ${quad.object.value}`);
              });
              stream.on("end", resolve);
              stream.on("error", reject);
            });
            const { queries, rowsRead: rows } = connection;
            return { found: found.sort(), queries, rows };
          };
          const terms = sizes.here.map((_, index) =>
            namedNode(`urn:t${index}`),
          );
          for (const position of ["subject", "object"] as const) {
            const predicate = namedNode(`urn:${position}`);
            const whole = await cost(store.match(null, predicate, null, graph));
            const some = await cost(
              position === "subject"
                ? store.matchAny(terms, predicate, null, graph)!
                : store.matchAny(null, predicate, terms, graph)!,
            );
            // A read of each term, for the few cases without many terms.
            const each = { queries: 0, rows: 0 };
            for (const term of terms.length > 5 ? [] : terms) {
              const { queries, rows } = await cost(
                position === "subject"
                  ? store.match(term, predicate, null, graph)
                  : store.match(null, predicate, term, graph),
              );
              each.queries += queries;
              each.rows += rows;
            }
            const best =
              each.queries > 0 && each.rows < whole.rows ? each : whole;
            const unasked = `urn:t${terms.length}`;
            const wanted = whole.found.filter(
              (quad) => !quad.split(" ").includes(unasked),
            );
            assert.equal(
              wanted.length,
              whole.found.length - (sizes.unasked ?? 9),
            );
            assert.deepEqual(some.found, wanted, position);
            assert.ok(
              some.queries <= MOST_QUERIES * best.queries &&
                some.rows <= MOST_ROWS * best.rows,
              `by ${position}: ${some.queries} queries and ${some.rows} rows, against ${best.queries} and ${best.rows}`,
            );
          }
        } finally {
          await d1.dispose();
        }
      });
    }
  }
}

/** insert gives term `index` as many quads in the graph as `sizes` says, with a predicate for the position. */
async function insert(
  connection: BilledConnection,
  sizes: number[],
  graph: string,
  position: "subject" | "object",
  worldId: string | undefined,
): Promise<void> {
  const quads = sizes.flatMap((size, index) =>
    Array.from({ length: size }, (_, more) => [index, more]),
  );
  const term = "'urn:t' || json_extract(value, '$[0]')";
  const other = "'urn:v' || json_extract(value, '$[1]')";
  const [s, o] = position === "subject" ? [term, other] : [other, term];
  await connection.execute({
    sql: `INSERT INTO quads (quad_id${worldId ? ", world_id" : ""}, s, s_type, p, o, o_type, g, g_type)
      SELECT ? || value${worldId ? ", ?" : ""}, ${s}, 'NamedNode', ?,
        ${o}, 'NamedNode', ?, ? FROM json_each(?)`,
    args: [
      `${position} ${graph}`,
      ...(worldId ? [worldId] : []),
      `urn:${position}`,
      graph,
      graph ? "NamedNode" : "DefaultGraph",
      JSON.stringify(quads),
    ],
  });
}
