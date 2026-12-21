import { expect, test } from "bun:test";
import { checkEmbeddingModels, modelKey } from "./embedding-model.ts";
import { FakeEmbeddingService } from "./fake-embedding-service.ts";

const service = new FakeEmbeddingService(2);

test("modelKey - is stable, so stored vectors stay findable", () => {
  // Pinned values: changing them orphans every stored vector.
  // Expected keys computed independently (Python, FNV-1a 64 over UTF-8).
  expect(modelKey("openai/text-embedding-3-small")).toBe("m1m4bfxso1rb2l");
  expect(modelKey("nomic-embed-text:v1.5/\u65e5\u672c\u8a9e-\xe9")).toBe(
    "m2avqlfpqo0b47",
  );
  expect(modelKey("")).toBe(
    `m${0xcbf29ce484222325n.toString(36).padStart(13, "0")}`,
  );
  expect(modelKey("a")).toBe(
    `m${0xaf63dc4c8601ec8cn.toString(36).padStart(13, "0")}`,
  );
});

test("modelKey - is short and distinct for distinct ids", () => {
  const ids = [
    "openai/text-embedding-3-small",
    "openai/text-embedding-3-large",
    "openrouter/openai/text-embedding-3-small",
    "tfjs-universal-sentence-encoder",
    "nomic-embed-text",
  ];
  const keys = ids.map(modelKey);
  expect(new Set(keys).size).toBe(ids.length);
  for (const key of keys) expect(key).toMatch(/^m[0-9a-z]{13}$/);
});

test("checkEmbeddingModels - accepts several models, including two of one width", () => {
  expect(() =>
    checkEmbeddingModels([
      { id: "a", dimensions: 384, service },
      { id: "b", dimensions: 384, service },
      { id: "c", dimensions: 3072, service },
    ]),
  ).not.toThrow();
});

test("checkEmbeddingModels - rejects an empty id, a bad width and a repeat", () => {
  expect(() =>
    checkEmbeddingModels([{ id: " ", dimensions: 2, service }]),
  ).toThrow("must not be empty");
  for (const dimensions of [0, -1, 1.5, Number.NaN]) {
    expect(() =>
      checkEmbeddingModels([{ id: "a", dimensions, service }]),
    ).toThrow("positive integer");
  }
  expect(() =>
    checkEmbeddingModels([
      { id: "a", dimensions: 2, service },
      { id: "a", dimensions: 2, service },
    ]),
  ).toThrow("listed twice");
});

test("FakeEmbeddingService - returns vectors of the width it was given", async () => {
  expect((await new FakeEmbeddingService().embed(["x"]))[0]!.length).toBe(32);
  const [v] = await new FakeEmbeddingService(5).embed(["x"]);
  expect([...v!]).toStrictEqual([1, 0, 0, 0, 0]);
  expect(() => new FakeEmbeddingService(0)).toThrow("positive integer");
});

test("checkEmbeddingModels and FakeEmbeddingService - accept a width of 1", async () => {
  expect(() =>
    checkEmbeddingModels([{ id: "a", dimensions: 1, service }]),
  ).not.toThrow();
  expect((await new FakeEmbeddingService(1).embed(["x"]))[0]!.length).toBe(1);
});
