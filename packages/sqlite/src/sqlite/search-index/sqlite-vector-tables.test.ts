import { test } from "node:test";
import { assertEquals, assertThrows } from "@std/assert";
import {
  FakeEmbeddingService,
  modelKey,
} from "@wazootech/worlds-sdk/search-index/embedding-service";
import { SqliteSchemaBuilder } from "../schema/sqlite-schema-builder.ts";
import {
  checkVectorTable,
  configuredVectorTables,
  LEGACY_MODEL_ID,
  legacyVectorTables,
  sqliteVectorSpaces,
  vectorTableFor,
} from "./sqlite-vector-tables.ts";

const service = new FakeEmbeddingService(4);
const models = [
  { id: "a", dimensions: 4, service },
  { id: "b", dimensions: 4, service },
];

test("vectorTableFor - names a table by model key", () => {
  assertEquals(vectorTableFor("a"), `chunks_vec_${modelKey("a")}`);
  assertEquals(vectorTableFor("a") === vectorTableFor("b"), false);
});

test("checkVectorTable - allows only names the store builds", () => {
  checkVectorTable({ table: "chunks_vec", dimensions: 1, cosine: false });
  checkVectorTable({
    table: vectorTableFor("a"),
    dimensions: 8192,
    cosine: true,
  });
  for (const table of [
    "x_chunks_vec",
    "chunks_vec; DROP TABLE quads",
    `${vectorTableFor("a")}x`,
    "chunks",
  ]) {
    assertThrows(
      () => checkVectorTable({ table, dimensions: 4, cosine: false }),
      RangeError,
      `not a vector table name: ${table}`,
    );
  }
});

test("checkVectorTable - refuses widths vec0 refuses", () => {
  for (const dimensions of [0, -1, 1.5, 8193]) {
    assertThrows(
      () =>
        checkVectorTable({ table: "chunks_vec", dimensions, cosine: false }),
      RangeError,
      `vector table chunks_vec has dimensions ${dimensions}; expected an integer in [1, 8192]`,
    );
  }
});

test("sqliteVectorSpaces - one cosine table per model", () => {
  assertEquals(
    sqliteVectorSpaces({ embeddingModels: models, vectorDimensions: 9 }),
    models.map((model) => ({
      modelId: model.id,
      service,
      table: vectorTableFor(model.id),
      dimensions: 4,
      cosine: true,
    })),
  );
  assertThrows(
    () =>
      sqliteVectorSpaces({
        embeddingModels: [models[0]!, models[0]!],
        vectorDimensions: 9,
      }),
    RangeError,
  );
});

test("sqliteVectorSpaces - the one-service form keeps chunks_vec", () => {
  assertEquals(
    sqliteVectorSpaces({ embeddingService: service, vectorDimensions: 9 }),
    [
      {
        modelId: LEGACY_MODEL_ID,
        service,
        table: "chunks_vec",
        dimensions: 9,
        cosine: false,
      },
    ],
  );
  assertEquals(LEGACY_MODEL_ID, "default");
  assertEquals(sqliteVectorSpaces({ vectorDimensions: 9 }), []);
  assertThrows(
    () =>
      sqliteVectorSpaces({
        embeddingModels: models,
        embeddingService: service,
        vectorDimensions: 9,
      }),
    RangeError,
    "set embeddingService or embeddingModels, not both",
  );
});

test("configuredVectorTables - only models change the builders' tables", () => {
  assertEquals(
    configuredVectorTables({ embeddingService: service, vectorDimensions: 9 }),
    undefined,
  );
  assertEquals(
    configuredVectorTables({ embeddingModels: models, vectorDimensions: 9 })
      ?.length,
    2,
  );
  assertEquals(legacyVectorTables(9), [
    { table: "chunks_vec", dimensions: 9, cosine: false },
  ]);
});

test("SqliteSchemaBuilder - model tables use cosine, chunks_vec keeps L2", () => {
  const tables = configuredVectorTables({
    embeddingModels: models,
    vectorDimensions: 9,
  });
  const ddl = new SqliteSchemaBuilder(9, {
    vectorSupported: true,
    vectorTables: tables,
  }).buildSqliteChunksVecTable();
  assertEquals(ddl.includes(`${vectorTableFor("a")} USING vec0`), true);
  assertEquals(ddl.includes("float[4] distance_metric=cosine"), true);
  const legacy = new SqliteSchemaBuilder(9, {
    vectorSupported: true,
  }).buildSqliteChunksVecTable();
  assertEquals(legacy.includes("chunks_vec USING vec0"), true);
  assertEquals(legacy.includes("distance_metric"), false);
});
