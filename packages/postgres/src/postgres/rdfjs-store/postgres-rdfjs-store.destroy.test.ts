// A destroyed PostgresRdfjsStore match stream reads no more pages.
import test from "node:test";
import assert from "node:assert/strict";
import { DataFactory } from "@wazootech/sparql-engine";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/postgres-rdfjs-store.ts";

const { namedNode, literal, quad } = DataFactory;
const PREDICATE = namedNode("urn:p");

/** counting wraps sql so each page query is recorded. */
function counting(sql: PostgresSql, pages: string[]): PostgresSql {
  return {
    unsafe<T>(query: string, params?: unknown[]): Promise<T[]> {
      if (query.startsWith("SELECT skey")) pages.push(query);
      return sql.unsafe<T>(query, params);
    },
    begin: (callback) => sql.begin(callback),
    end: () => sql.end(),
  };
}

for (const error of [undefined, new Error("stop")]) {
  test(`a destroyed match stream reads no more pages (${error})`, async () => {
    const sql = await createPGliteSql();
    try {
      const writer = new PostgresRdfjsStore({ sql });
      await writer.ensureSchema();
      for (const index of [1, 2, 3, 4, 5]) {
        writer.addQuad(
          quad(namedNode(`urn:s${index}`), PREDICATE, literal("x")),
        );
      }
      await writer.flush();

      const pages: string[] = [];
      const store = new PostgresRdfjsStore({
        sql: counting(sql, pages),
        matchPageSize: 2,
      });
      // The first quad, and the last quad of a page.
      for (const stopAfter of [1, 2]) {
        pages.length = 0;
        let seen = 0;
        let pagesWhenStopped = 0;
        await new Promise<void>((resolve) => {
          const stream = store.match(null, PREDICATE);
          stream.on("error", () => {});
          stream.on("data", () => {
            if (++seen !== stopAfter) return;
            pagesWhenStopped = pages.length;
            stream.destroy(error);
            resolve();
          });
        });
        await new Promise((resolve) => setTimeout(resolve, 50));
        assert.deepStrictEqual(seen, stopAfter);
        assert.deepStrictEqual(pages.length, pagesWhenStopped);
      }
    } finally {
      await sql.end();
    }
  });
}
