import assert from "node:assert/strict";
import { test } from "node:test";
import { serverConfig } from "./open-server.ts";

test("serverConfig - no URL, no database", () => {
  assert.equal(serverConfig({ WORLDS_LIBSQL_TOKEN: "t" }), undefined);
});

test("serverConfig - accepts a database on this machine", () => {
  for (const url of [
    "http://localhost:8080",
    "ws://127.0.0.1:8080",
    "http://[::1]:8080",
  ]) {
    assert.deepEqual(serverConfig({ WORLDS_LIBSQL_URL: url }), {
      url,
      authToken: undefined,
    });
  }
});

test("serverConfig - refuses any other database without the opt-in", () => {
  for (const url of [
    "libsql://db-org.turso.io",
    "https://localhost.example.com",
    "http://192.168.0.2:8080",
  ]) {
    for (const optIn of [undefined, "", "no"]) {
      assert.throws(
        () =>
          serverConfig({
            WORLDS_LIBSQL_URL: url,
            WORLDS_LIBSQL_DROP_ALL_TABLES: optIn,
          }),
        /drop every table/,
      );
    }
  }
});

test("serverConfig - passes the token on once opted in", () => {
  const url = "libsql://db-org.turso.io";
  assert.deepEqual(
    serverConfig({
      WORLDS_LIBSQL_URL: url,
      WORLDS_LIBSQL_TOKEN: "a-token",
      WORLDS_LIBSQL_DROP_ALL_TABLES: "yes",
    }),
    { url, authToken: "a-token" },
  );
});
