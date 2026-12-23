import assert from "node:assert/strict";
import test from "node:test";
import {
  listFailures,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import { buildProvenanceTable } from "@wazootech/worlds-sqlite/sql-core";
import { D1QuadStore } from "@/cloudflare/quad-store/mod.ts";
import { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import { D1SearchQueryBuilder } from "@/cloudflare/search-index/d1-search-query-builder.ts";
import {
  fact,
  importOf,
  iri,
  openWorld,
  withD1,
} from "./provenance-test-helpers.ts";

const red = fact("car", "color", "red");
const blue = fact("car", "color", "blue");
const wheels = fact("car", "wheels", "4");

test("commit IDs: an import returns the ID its records carry", () =>
  withD1(async (substrate) => {
    const { sdk, store } = await openWorld(substrate);
    const first = await sdk.import(importOf([red, wheels]));
    const second = await sdk.import(importOf([blue], { mode: "replace" }));
    assert.ok(first.commitId);
    assert.ok(second.commitId);
    assert.notEqual(first.commitId, second.commitId);
    const ids = (await store.list()).map((record) => record.commitId);
    // red and wheels; then red and wheels removed, blue written.
    assert.deepEqual(ids, [
      first.commitId,
      first.commitId,
      second.commitId,
      second.commitId,
      second.commitId,
    ]);
  }));

test("commit IDs: a commit that changes nothing returns none", () =>
  withD1(async (substrate) => {
    const { sdk, store } = await openWorld(substrate);
    await sdk.import(importOf([red]));
    const again = await sdk.import(importOf([red]));
    assert.equal(again.commitId, undefined);
    assert.equal((await store.list()).length, 1);
  }));

test("commit IDs: a SPARQL update records one ID", () =>
  withD1(async (substrate) => {
    const { sdk, store } = await openWorld(substrate);
    await sdk.sparql({
      query: `INSERT DATA { <${iri("a").value}> <${iri("b").value}> "1", "2" }`,
    });
    const ids = new Set((await store.list()).map((r) => r.commitId));
    assert.equal(ids.size, 1);
    assert.equal(typeof [...ids][0], "string");
  }));

test("commit IDs: a record written on its own keeps the given ID", () =>
  withD1(async (substrate) => {
    const { store } = await openWorld(substrate);
    await store.record({ quadId: "q1", commitId: "c1" });
    await store.record({ quadId: "q2" });
    const [given, none] = await store.list();
    assert.equal(given!.commitId, "c1");
    assert.equal(none!.commitId, undefined);
  }));

test("commit IDs: a provenance table from before them gains the column", () =>
  withD1(async (substrate) => {
    const old = buildProvenanceTable().map((sql) =>
      sql.replace(", commit_id TEXT", ""),
    );
    // The rest of the database exists, as it did when such a table was made.
    await openWorld(substrate);
    for (const sql of ["DROP TABLE provenance", ...old]) {
      await substrate.connection.execute({ sql });
    }
    await substrate.connection.execute({
      sql: "INSERT INTO provenance (quad_id, type, recorded_at) VALUES ('old', 'write', '2026-01-01')",
    });
    const { sdk, store } = await openWorld(substrate);
    const { commitId } = await sdk.import(importOf([red]));
    const [legacy, recorded] = await store.list();
    assert.equal(legacy!.commitId, undefined);
    assert.equal(recorded!.commitId, commitId);
    await openWorld(substrate); // a second ensureSchema leaves it as it is
  }));

test("commit IDs: D1 passes the SDK's provenance conformance suite", () =>
  withD1(async (substrate) => {
    let world = 0;
    const report = await runProvenanceConformanceSuite({
      randomCommits: 40,
      create: async () => {
        // Each case gets its own world in the one database.
        const worldId = `case-${world++}`;
        const { store } = await openWorld(substrate, { worldId });
        const { connection } = substrate;
        const quads = new D1RdfjsStore({ connection, worldId });
        const quadStore = new D1QuadStore({
          connection,
          store: quads,
          searchQueryBuilder: new D1SearchQueryBuilder(32, { worldId }),
          worldId,
          provenance: { enabled: true },
        });
        return {
          commit: async (patch, context) => {
            await quadStore
              .createTransaction()
              .removeQuads(patch.deletions ?? [])
              .addQuads(patch.insertions ?? [])
              .commit(context);
          },
          storedQuads: () => quads.getQuads(),
          records: () => store.list(),
        };
      },
    });
    assert.deepEqual(listFailures(report), []);
  }));
