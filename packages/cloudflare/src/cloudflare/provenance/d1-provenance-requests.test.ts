import assert from "node:assert/strict";
import { test } from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  EX,
  fact,
  importOf,
  iri,
  openWorld,
  withD1,
} from "./provenance-test-helpers.ts";

const color = (value: string) => fact("car", "color", value);
const recolor = (to: string) =>
  `PREFIX ex: <${EX}> DELETE { ?s ex:color ?o } INSERT { ?s ex:color "${to}" } WHERE { ?s ex:color ?o }`;

test("provenance: a SPARQL update records its writer and source on both sides of a correction", () =>
  withD1(async (substrate) => {
    const { sdk, store } = await openWorld(substrate);
    await sdk.import(
      importOf([color("red")], { provenance: { writer: "agent-1" } }),
    );
    await sdk.sparql({
      query: recolor("blue"),
      provenance: { writer: "agent-2", source: "chat" },
    });

    const [write] = await store.list({ quadId: hashQuad(color("blue")) });
    const [removal] = await store.list({ type: "remove" });
    assert.equal(write!.supersedesQuadId, hashQuad(color("red")));
    assert.equal(removal!.quadId, hashQuad(color("red")));
    for (const record of [write!, removal!]) {
      assert.equal(record.writer, "agent-2");
      assert.equal(record.source, "chat");
    }

    await sdk.sparql({ query: recolor("green") });
    const [unnamed] = await store.list({ quadId: hashQuad(color("green")) });
    assert.equal(unnamed!.writer, undefined);
  }));

test("provenance: updates running at the same time keep their own writers", () =>
  withD1(async (substrate) => {
    const { sdk, store } = await openWorld(substrate);
    const names = Array.from({ length: 8 }, (_, i) => `agent-${i}`);
    await Promise.all(
      names.map((name) =>
        sdk.sparql({
          query: `PREFIX ex: <${EX}> INSERT DATA { ex:${name} ex:name "${name}" }`,
          provenance: { writer: name },
        }),
      ),
    );
    for (const name of names) {
      const [record] = await store.list({
        quadId: hashQuad(fact(name, "name", name)),
      });
      assert.equal(record!.writer, name);
    }
  }));

test("provenance: a limited query returns that many quads and stops reading pages", () =>
  withD1(async (substrate) => {
    const { database } = substrate;
    let reads = 0;
    const counting: D1DatabaseLike = {
      prepare: (sql) => {
        if (/FROM quads/i.test(sql)) reads++;
        return database.prepare(sql);
      },
      exec: (sql) => database.exec(sql),
      batch: (statements) => database.batch(statements),
    };
    const { sdk } = await openWorld(substrate, {
      database: counting,
      matchPageSize: 10,
    });
    const parts = Array.from({ length: 100 }, (_, i) =>
      fact("car", "part", `part-${i}`),
    );
    await sdk.import(importOf(parts, { provenance: { writer: "agent-1" } }));
    const subject = iri("car");

    // One query looks for a small match first. This subject has too many quads.
    for (const [limit, queries] of [
      [1, 2],
      [10, 2],
      [15, 3],
      [20, 3],
    ] as const) {
      reads = 0;
      const some = await sdk.provenance({ subject, limit });
      assert.equal(some.results.length, limit);
      assert.ok(some.results.every((r) => r.records[0]?.writer === "agent-1"));
      assert.equal(reads, queries, `limit ${limit}`);
    }

    reads = 0;
    assert.equal((await sdk.provenance({ subject })).results.length, 100);
    assert.ok(reads >= 10, `an unlimited query read ${reads} pages`);

    const more = await sdk.provenance({ subject, limit: 500 });
    assert.equal(more.results.length, 100);

    // A small limit does not turn a small match into a read of the world.
    reads = 0;
    const object = DataFactory.literal("part-7");
    const one = await sdk.provenance({ subject, object, limit: 1 });
    assert.equal(one.results.length, 1);
    assert.equal(reads, 1);
  }));

test("provenance: updates that name a writer never share blank nodes", () =>
  withD1(async (substrate) => {
    const { sdk } = await openWorld(substrate);
    const { sdk: other } = await openWorld(substrate);
    const people = ["Ann", "Bob", "Cy", "Di"];
    for (const [i, name] of people.entries()) {
      await (i < 2 ? sdk : other).sparql({
        query: `PREFIX ex: <${EX}> INSERT DATA { [] ex:name "${name}" }`,
        ...(i % 2 === 0 && { provenance: { writer: name } }),
      });
    }
    const { results } = await sdk.provenance({ predicate: iri("name") });
    assert.equal(
      new Set(results.map(({ quad }) => quad.subject.value)).size,
      people.length,
    );
  }));

test("provenance: a literal with a text direction keeps its records", () =>
  withD1(async (substrate) => {
    const { sdk } = await openWorld(substrate);
    const object = DataFactory.literal("x", {
      language: "ar",
      direction: "rtl",
    });
    const quad = DataFactory.quad(iri("a"), iri("b"), object);
    await sdk.import(importOf([quad], { provenance: { writer: "agent-1" } }));

    const { results } = await sdk.provenance({ subject: iri("a") });
    assert.equal(results.length, 1);
    assert.equal(results[0]!.quadId, hashQuad(quad));
    assert.deepEqual(
      results[0]!.records.map(({ type, writer }) => ({ type, writer })),
      [{ type: "write", writer: "agent-1" }],
    );
  }));
