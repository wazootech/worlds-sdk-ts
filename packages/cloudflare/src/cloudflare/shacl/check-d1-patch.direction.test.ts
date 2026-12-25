import assert from "node:assert/strict";
import test from "node:test";
import { InvalidShapesError } from "@wazootech/worlds-sdk/shacl";
import { rejected } from "../../../test/thrown.ts";
import { openWorld, withD1 } from "./shacl-test-helpers.ts";
import { OLD_SHAPES_GRAPH } from "./shapes-graph.ts";

test("a shape literal that differs from a stored one only in direction counts", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    const dirLang = "http://www.w3.org/1999/02/22-rdf-syntax-ns#dirLangString";
    await d1.connection.execute({
      sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 9999)
        INSERT INTO quads (quad_id, s, s_type, p, o, o_type, g, g_type)
        SELECT i, 'urn:' || i, 'NamedNode', 'urn:p', 'urn:o', 'NamedNode', '${OLD_SHAPES_GRAPH}', 'NamedNode' FROM n`,
    });
    await d1.connection.execute({
      sql: `INSERT INTO quads (quad_id, s, s_type, p, o, o_type, o_datatype, o_lang, o_direction, g, g_type)
        VALUES ('ltr', 'urn:s', 'NamedNode', 'urn:p', 'x', 'Literal', ?, 'en', 'ltr', '${OLD_SHAPES_GRAPH}', 'NamedNode')`,
      args: [dirLang],
    });
    // The stored shapes are exactly 10,000, so a new one is one too many.
    const error = await rejected(
      () =>
        world.update(
          `INSERT DATA { GRAPH <${OLD_SHAPES_GRAPH}> { <urn:s> <urn:p> "x"@en--rtl } }`,
        ),
      InvalidShapesError,
    );
    assert.match(error.message, /at most 10000 quads/);
  });
});
