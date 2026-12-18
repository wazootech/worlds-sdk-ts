import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { DataFactory } from "n3";
import { DEFAULT_VECTOR_DIMENSIONS } from "@wazootech/worlds-sdk/search-index";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { createLibsqlWorldsSdk } from "@/libsql/create-libsql-sdk.ts";
import { existingVectorDimensions } from "./existing-vector-dimensions.ts";

test("a new database gets the SDK's default vector width", async () => {
  const client = createClient({ url: ":memory:" });
  assert.deepStrictEqual(await existingVectorDimensions(client), undefined);
  await createLibsqlWorldsSdk({ client });
  assert.deepStrictEqual(
    await existingVectorDimensions(client),
    DEFAULT_VECTOR_DIMENSIONS,
  );
  client.close();
});

test("a database made at another width keeps it when none is set", async () => {
  const client = createClient({ url: ":memory:" });
  await createLibsqlWorldsSdk({ client, vectorDimensions: 32 });
  // FakeEmbeddingService makes 32-dimension vectors, which a 1536 default refuses.
  const sdk = await createLibsqlWorldsSdk({
    client,
    embeddingService: new FakeEmbeddingService(),
  });
  const { quad, namedNode, literal } = DataFactory;
  const fact = quad(namedNode("urn:s"), namedNode("urn:p"), literal("kept"));
  await sdk.import({ source: { kind: "quads", quads: [fact] } });
  assert.deepStrictEqual(await existingVectorDimensions(client), 32);
  client.close();
});
