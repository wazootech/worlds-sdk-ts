import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import type { CloudflareWorldsSdkOptions } from "@/cloudflare/create-cloudflare-sdk.ts";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { NOT_SHAPES, OLD_SHAPES_GRAPH } from "./shapes-graph.ts";

export const PREFIXES = `
  PREFIX ex: <http://example.org/>
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  PREFIX sh: <http://www.w3.org/ns/shacl#>
`;

/** PERSON_SHAPE says that every person has exactly one name. */
export const PERSON_SHAPE = `
  ex:PersonShape a sh:NodeShape ; sh:targetClass ex:Person ;
    sh:property ex:PersonName .
  ex:PersonName sh:path ex:name ; sh:minCount 1 ; sh:maxCount 1 .
`;

type WorldOptions = Omit<CloudflareWorldsSdkOptions, "database">;

/** openWorld opens a world in a test database, with the few calls the tests make. */
export async function openWorld(d1: TestD1, options: WorldOptions = {}) {
  const sdk = await createCloudflareWorldsSdk({
    database: d1.database,
    searchIndexOnImport: "disabled",
    ...options,
  });
  const update = async (body: string) => {
    await sdk.sparql({ query: PREFIXES + body });
  };
  return {
    sdk,
    update,
    addShapes: (shapes: string, graph = OLD_SHAPES_GRAPH) =>
      update(`INSERT DATA { GRAPH <${graph}> { ${shapes} } }`),
    importTurtle: (data: string, mode: "merge" | "replace" = "merge") =>
      sdk.import({
        mode,
        source: {
          kind: "serialized",
          data: PREFIXES + data,
          contentType: "text/turtle",
        },
      }),
  };
}

/** withD1 runs a test against its own empty database. */
export async function withD1(run: (d1: TestD1) => Promise<void>) {
  const d1 = await createTestD1();
  try {
    await run(d1);
  } finally {
    await d1.dispose();
  }
}

/** dataRows lists what is stored outside the shapes graph, at either address. */
export async function dataRows(d1: TestD1): Promise<string[]> {
  const { rows } = await d1.connection.execute<Record<string, string>>({
    sql: `SELECT s, p, o FROM quads WHERE ${NOT_SHAPES} ORDER BY s, p, o`,
  });
  return rows.map((row) =>
    [row.s, row.p, row.o].map((value) => value!.split(/[#/]/).pop()).join(" "),
  );
}

/** recordStatements notes every statement that is read through the connection. */
export function recordStatements(d1: TestD1): D1Statement[] {
  const statements: D1Statement[] = [];
  const execute = d1.connection.execute.bind(d1.connection);
  d1.connection.execute = (statement) => {
    statements.push(statement);
    return execute(statement);
  };
  return statements;
}
