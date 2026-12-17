/**
 * Two behaviours this package gets from others, checked through its own SDK: the
 * last operation of an update wins (worlds-sdk), and keyword search splits a
 * query where the stored text is split (worlds-sqlite).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { createLibsqlWorldsSdk } from "@/libsql/mod.ts";

const fact = '<urn:a> <urn:p> "the covid-19 vaccine"';
const insert = `INSERT DATA { ${fact} }`;
const remove = `DELETE DATA { ${fact} }`;

const updates: Array<[string, boolean]> = [
  [`${insert} ; ${remove}`, false],
  [`${remove} ; ${insert}`, true],
];
for (const stored of [true, false]) {
  for (const [update, present] of updates) {
    test(`${update}, ${stored ? "stored" : "missing"} before`, async () => {
      const sdk = await createLibsqlWorldsSdk({
        client: createClient({ url: ":memory:" }),
      });
      if (stored) await sdk.sparql({ query: insert });
      await sdk.sparql({ query: update });

      const ask = await sdk.sparql({ query: `ASK { ${fact} }` });
      assert.deepStrictEqual(
        ask.kind === "ask" && ask.data.boolean,
        present,
        "stored",
      );
      for (const query of ["covid-19", "covid 19", "vaccine"]) {
        const { results } = await sdk.search({ query });
        assert.deepStrictEqual(
          (results ?? []).length,
          present ? 1 : 0,
          `search for ${query}`,
        );
      }
    });
  }
}
