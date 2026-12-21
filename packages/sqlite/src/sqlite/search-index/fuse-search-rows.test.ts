import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { fuseRanks } from "@wazootech/worlds-sdk/search-index";
import { fuseSearchRows, type SearchRow } from "./fuse-search-rows.ts";
import { LEGACY_MODEL_ID, vectorTableFor } from "./sqlite-vector-tables.ts";

const row = (id: number, subject = `urn:s${id}`): SearchRow => ({
  chunk_id: id,
  subject,
  predicate: "urn:p",
  graph: "",
  value: `text ${id}`,
});

const all = { limit: 10, minScore: 0 };

test("fuseSearchRows - scores with fuseRanks and sorts best first", async () => {
  const keyword = [row(1), row(2)];
  const vector = [row(2), row(3)];
  const { results, mode } = await fuseSearchRows(
    [{ rows: keyword }, { modelId: "m", rows: vector }],
    all,
  );
  const expected = fuseRanks([
    ["1", "2"],
    ["2", "3"],
  ]);
  assertEquals(mode, "hybrid");
  assertEquals(
    results.map((result) => result.subject),
    ["urn:s2", "urn:s1", "urn:s3"],
  );
  assertEquals(
    results.map((result) => result.score),
    [expected.get("2"), expected.get("1"), expected.get("3")],
  );
  assertEquals(results[0]!.scoreType, "rrf");
  assertEquals(results[0]!.text, "text 2");
  assertEquals(results[0]!.id.length > 0, true);
});

test("fuseSearchRows - ties order by subject, then limit applies", async () => {
  const { results } = await fuseSearchRows(
    [{ rows: [row(1, "urn:b")] }, { modelId: "m", rows: [row(2, "urn:a")] }],
    { limit: 1, minScore: 0 },
  );
  assertEquals(
    results.map((result) => result.subject),
    ["urn:a"],
  );
});

test("fuseSearchRows - minScore keeps scores equal to it", async () => {
  const lists = [{ rows: [row(1), row(2)] }];
  const top = fuseRanks([["1", "2"]]).get("1")!;
  const { results } = await fuseSearchRows(lists, { limit: 10, minScore: top });
  assertEquals(
    results.map((result) => result.subject),
    ["urn:s1"],
  );
});

test("fuseSearchRows - names the model only when one named model ran", async () => {
  const one = await fuseSearchRows(
    [{ rows: [row(1)] }, { modelId: "m", rows: [row(2)] }],
    all,
  );
  assertEquals(
    one.results.map((result) => [result.subject, result.model]),
    [
      ["urn:s1", undefined],
      ["urn:s2", "m"],
    ],
  );
  assertEquals("model" in one.results[0]!, false);
  const two = await fuseSearchRows(
    [
      { modelId: "m", rows: [row(1)] },
      { modelId: "n", rows: [row(2)] },
    ],
    all,
  );
  assertEquals(two.mode, "semantic");
  assertEquals(
    two.results.every((result) => !("model" in result)),
    true,
  );
  const legacy = await fuseSearchRows(
    [{ modelId: LEGACY_MODEL_ID, table: "chunks_vec", rows: [row(1)] }],
    all,
  );
  assertEquals("model" in legacy.results[0]!, false);
  // A model may be named "default" too; only chunks_vec's model is unnamed.
  const named = await fuseSearchRows(
    [{ modelId: "default", table: vectorTableFor("default"), rows: [row(1)] }],
    all,
  );
  assertEquals(named.results[0]!.model, "default");
});

test("fuseSearchRows - mode follows the lists that ran", async () => {
  assertEquals((await fuseSearchRows([{ rows: [] }], all)).mode, "keyword");
  assertEquals(
    (await fuseSearchRows([{ modelId: "m", rows: [] }], all)).mode,
    "semantic",
  );
  assertEquals((await fuseSearchRows([], all)).mode, undefined);
});
