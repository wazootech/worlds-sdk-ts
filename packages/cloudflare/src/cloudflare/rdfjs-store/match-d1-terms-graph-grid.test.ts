import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { BilledConnection } from "./billed-connection-test-helper.ts";
import { collectQuads } from "./d1-rdfjs-store-read.ts";
import { namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { D1RdfjsStore } from "./mod.ts";
import { QUERY_ROWS } from "./whole-read-check.ts";

/** MOST_COST is how many times the cheaper of a whole read and a read of each term a lookup may cost. */
const MOST_COST = 4;

const PAGE = 1000;
const GRAPH = namedNode("urn:g");
const P = namedNode("urn:p");

/** insert gives each of `terms` subjects its part of `size` quads in a graph. */
const insert = (
  connection: BilledConnection,
  [prefix, terms, size, graph]: [string, number, number, string],
) =>
  connection.execute({
    sql: `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?)
      INSERT INTO quads (quad_id, world_id, s, s_type, p, o, o_type, g, g_type)
      SELECT lower(hex(randomblob(8))), 'w', ? || (i % CAST(? AS INTEGER)), 'NamedNode', 'urn:p', 'urn:v' || i, 'NamedNode', ?, 'NamedNode' FROM n`,
    args: [size, prefix, terms, graph],
  });

for (const pages of [2, 5]) {
  for (const terms of [1, 20, 300]) {
    test(`${terms} terms cost at most ${MOST_COST} times the cheaper way, whatever other graphs hold, in a pattern of ${pages} pages`, async () => {
      const d1 = await createTestD1();
      try {
        const connection = new BilledConnection(d1.database, true);
        const options = { connection, worldId: "w", matchPageSize: PAGE };
        const store = new D1RdfjsStore(options);
        await store.ensureSchema();
        connection.worldIndexed = true;
        const size = pages * PAGE;
        await insert(connection, ["urn:t", terms, terms, GRAPH.value]);
        await insert(connection, [
          "urn:unasked",
          100,
          size - terms,
          GRAPH.value,
        ]);
        const asked = Array.from({ length: terms }, (_, index) =>
          namedNode(`urn:t${index}`),
        );
        const cost = async (streams: (() => rdfjs.Stream<rdfjs.Quad>)[]) => {
          connection.queries = connection.rowsRead = 0;
          let found = 0;
          for (const open of streams) {
            found += (await collectQuads(open())).length;
          }
          const { queries, rowsRead } = connection;
          return { found, cost: queries * QUERY_ROWS + rowsRead };
        };
        const whole = await cost([() => store.match(null, P, null, GRAPH)]);
        let best = whole.cost;
        let elsewhere = 0;
        for (const ratio of [0.25, 1, 2, 5, 7, 16]) {
          const more = ratio * size - elsewhere;
          await insert(connection, ["urn:t", terms, more, "urn:other"]);
          elsewhere += more;
          const some = await cost([
            () => store.matchAny(asked, P, null, GRAPH)!,
          ]);
          // So many reads never cost less than one of a few pages.
          if (terms < 300) {
            const reads = asked.map(
              (term) => () => store.match(term, P, null, GRAPH),
            );
            best = Math.min(whole.cost, (await cost(reads)).cost);
          }
          assert.equal(some.found, terms);
          assert.ok(
            some.cost <= MOST_COST * best,
            `${ratio} times elsewhere: ${some.cost}, against ${best}`,
          );
        }
      } finally {
        await d1.dispose();
      }
    });
  }
}
