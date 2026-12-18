import { expect, test } from "bun:test";
import { buildChunkFtsValue } from "./search-chunk-fts.ts";

const chunk = {
  quad_id: "q1",
  subject: "urn:secret:subject",
  predicate: "urn:secret:predicate",
  graph: "urn:secret:graph",
  value: "public literal text",
};

test("buildChunkFtsValue indexes only the object literal text (parity #22)", () => {
  expect(buildChunkFtsValue(chunk)).toBe("public literal text");
});

test("buildChunkFtsValue ignores label aliases a caller still passes", () => {
  const fts = buildChunkFtsValue(chunk, {
    labelLiteralsForSubject: ["Secret Alias"],
  });
  expect(fts).toBe("public literal text");
});
