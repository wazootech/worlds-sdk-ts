import assert from "node:assert/strict";
import test from "node:test";
import type { ProvenanceQueryResult } from "@wazootech/worlds-sdk/quad-store";
import { hashQuad, hashQuads } from "@wazootech/worlds-sdk/quad-store";
import { RdfjsQuadStore } from "@wazootech/worlds-sdk/rdfjs";
import { purgeWorld } from "@/cloudflare/purge-world.ts";
import { rejected } from "../../../test/thrown.ts";
import { MAX_LIST_LENGTH } from "@wazootech/worlds-sqlite/sql-core";
import {
  disagreements,
  EX,
  fact,
  importOf,
  iri,
  openWorld,
  withD1,
} from "./provenance-test-helpers.ts";

const red = fact("car", "color", "red");
const blue = fact("car", "color", "blue");
const wheels = fact("car", "wheels", "4");

/**
 * timeless drops timestamps and empty fields so two stores can be compared.
 * Commit IDs are random, so it numbers them in the order they first appear.
 */
function timeless(results: ProvenanceQueryResult[]) {
  const sorted = JSON.parse(JSON.stringify(results), (key, value) =>
    key === "recordedAt" || key === "quad" ? undefined : value,
  ) as ProvenanceQueryResult[];
  sorted.sort((a, b) => a.quadId.localeCompare(b.quadId));
  const commits = new Map<unknown, number>();
  return JSON.parse(JSON.stringify(sorted), (key, value) => {
    if (key !== "commitId") return value;
    if (!commits.has(value)) commits.set(value, commits.size);
    return commits.get(value);
  }) as ProvenanceQueryResult[];
}

test("provenance: an import records time, writer and source, and a correction links back", () =>
  withD1(async (substrate) => {
    const { sdk } = await openWorld(substrate);
    const before = new Date().toISOString();
    await sdk.import(
      importOf([red], { provenance: { writer: "agent-1", source: "feed" } }),
    );
    await sdk.import(
      importOf([blue], { mode: "replace", provenance: { writer: "agent-2" } }),
    );

    const { results } = await sdk.provenance({ subject: iri("car") });
    assert.equal(results.length, 1);
    const [result] = results;
    assert.equal(result!.records[0]!.writer, "agent-2");
    assert.equal(result!.records[0]!.supersedesQuadId, hashQuad(red));
    assert.ok(result!.records[0]!.recordedAt >= before);
    const [ancestor] = result!.history.supersedes;
    assert.equal(ancestor!.quadId, hashQuad(red));
    assert.equal(ancestor!.type, "remove");
  }));

test("provenance: matches the SDK's in-memory store over a chain of replacements", () =>
  withD1(async (substrate) => {
    const { sdk } = await openWorld(substrate);
    const memory = new RdfjsQuadStore({ provenance: { enabled: true } });
    for (const [writer, color] of ["red", "blue", "green", "red"].entries()) {
      const request = () =>
        importOf([fact("car", "color", color)], {
          mode: "replace",
          provenance: { writer: `agent-${writer}` },
        });
      await sdk.import(request());
      await memory.import(request());
    }
    const query = { subject: iri("car") };
    const actual = await sdk.provenance(query);
    const expected = await memory.provenanceQuery(query);
    assert.deepEqual(timeless(actual.results), timeless(expected.results));
  }));

test("provenance: SPARQL UPDATE is recorded, without a writer", () =>
  withD1(async (substrate) => {
    const { sdk, store } = await openWorld(substrate);
    await sdk.import(importOf([red], { provenance: { writer: "agent-1" } }));
    await sdk.sparql({
      query: `PREFIX ex: <${EX}> DELETE { ?s ex:color ?o } INSERT { ?s ex:color "blue" } WHERE { ?s ex:color ?o }`,
    });
    const [write] = await store.list({ quadId: hashQuad(blue) });
    assert.equal(write!.supersedesQuadId, hashQuad(red));
    assert.equal(write!.writer, undefined);
    const removals = await store.list({ type: "remove" });
    assert.deepEqual(
      removals.map((record) => record.quadId),
      [hashQuad(red)],
    );
    assert.deepEqual(await disagreements(substrate), []);
  }));

test("provenance: importing the same data again records nothing", () =>
  withD1(async (substrate) => {
    const { sdk, store } = await openWorld(substrate);
    await sdk.import(importOf([red, wheels]));
    const first = await store.list();
    await sdk.import(importOf([red, wheels]));
    await sdk.import(importOf([wheels, red], { mode: "replace" }));
    await sdk.sparql({
      query: `PREFIX ex: <${EX}> DELETE DATA { ex:car ex:color "never there" }`,
    });
    assert.deepEqual(await store.list(), first);
    assert.equal(first.length, 2);
  }));

test("provenance: a replace too long for one D1 value links every quad", () =>
  withD1(async (substrate) => {
    const { sdk, store } = await openWorld(substrate);
    // Three bytes a character: one list of them all would be over D1's 2 MB.
    const long = "\u6f22".repeat(5000);
    const count = Math.ceil(MAX_LIST_LENGTH / long.length) + 50;
    const version = (value: string) =>
      Array.from({ length: count }, (_, i) => fact(`${long}${i}`, "n", value));
    await sdk.import(importOf(version("old")));
    await sdk.import(importOf(version("new"), { mode: "replace" }));
    const replaced = new Map(
      (await store.list()).map((r) => [r.quadId, r.supersedesQuadId]),
    );
    const old = hashQuads(version("old"));
    hashQuads(version("new")).forEach((id, i) =>
      assert.equal(replaced.get(id), old[i]),
    );
    assert.equal((await store.list({ type: "remove" })).length, count);
    assert.deepEqual(await disagreements(substrate), []);
  }));

test("provenance: a world that opts in later keeps its old quads, with no made-up records", () =>
  withD1(async (substrate) => {
    const old = await openWorld(substrate, { provenance: undefined });
    await old.sdk.import(importOf([red]));
    const tables = await substrate.connection.execute({
      sql: "SELECT name FROM sqlite_master WHERE name = 'provenance'",
    });
    assert.equal(tables.rows.length, 0);
    const error = await rejected(() => old.sdk.provenance({}));
    assert.match(String(error), /Provenance is not configured/);
    const historyError = await rejected(() => old.sdk.historyStart());
    assert.equal(
      (historyError as Error).message,
      "History is not configured: turn on provenance.",
    );

    const { sdk } = await openWorld(substrate);
    await sdk.import(importOf([red]));
    const { results } = await sdk.provenance({ subject: iri("car") });
    assert.equal(results.length, 1);
    assert.deepEqual(results[0]!.records, []);
  }));

test("provenance: worlds never see each other's records, and a purge removes them", () =>
  withD1(async (substrate) => {
    const a = await openWorld(substrate, { worldId: "w-a" });
    const b = await openWorld(substrate, { worldId: "w-b" });
    await a.sdk.import(importOf([red], { provenance: { writer: "a" } }));
    await b.sdk.import(importOf([red], { provenance: { writer: "b" } }));
    await b.sdk.import(
      importOf([blue], { mode: "replace", provenance: { writer: "b" } }),
    );
    const seenByA = await a.sdk.provenance({ subject: iri("car") });
    assert.equal(seenByA.results[0]!.records.length, 1);
    assert.equal(seenByA.results[0]!.records[0]!.writer, "a");
    assert.deepEqual(seenByA.results[0]!.history.supersededBy, []);

    await purgeWorld({ connection: substrate.connection, worldId: "w-b" });
    assert.deepEqual(await b.store.list(), []);
    assert.equal((await a.store.list()).length, 1);
  }));

test("provenance: inferred quads have none", () =>
  withD1(async (substrate) => {
    const { sdk, store } = await openWorld(substrate, {
      inference: { enabled: true },
    });
    await sdk.sparql({
      query: `PREFIX ex: <${EX}> PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
        INSERT DATA { ex:Car rdfs:subClassOf ex:Vehicle . ex:car a ex:Car }`,
    });
    const rows = await substrate.connection.execute<{ derived: number }>({
      sql: "SELECT derived FROM quads",
    });
    assert.ok(rows.rows.some((row) => Number(row.derived) === 1));
    assert.equal((await store.list()).length, 2);
  }));
