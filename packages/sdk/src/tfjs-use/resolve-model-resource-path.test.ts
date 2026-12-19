import { afterEach, expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveModelResourcePath } from "./resolve-model-resource-path.ts";

const { getBuiltinModule } = process;

afterEach(() => {
  process.getBuiltinModule = getBuiltinModule;
});

test("resolveModelResourcePath - returns URLs without loading node modules", () => {
  const load = spyOn(process, "getBuiltinModule");
  for (const url of [
    "https://example.org/model.json",
    "http://example.org/model.json",
    "file:///models/model.json",
  ]) {
    expect(resolveModelResourcePath(url)).toBe(url);
  }
  expect(load).not.toHaveBeenCalled();
  load.mockRestore();
});

test("resolveModelResourcePath - turns local paths into file URLs", () => {
  const expected = pathToFileURL(import.meta.path).href;
  const relative = import.meta.path.slice(process.cwd().length + 1);

  expect(resolveModelResourcePath(import.meta.path)).toBe(expected);
  expect(resolveModelResourcePath(relative)).toBe(expected);
  const missing = resolve("missing model.json");
  expect(resolveModelResourcePath(missing)).toBe(pathToFileURL(missing).href);
});

test("resolveModelResourcePath - returns a relative path that does not exist", () => {
  expect(resolveModelResourcePath("missing/model.json")).toBe(
    "missing/model.json",
  );
});

test("resolveModelResourcePath - returns paths where there are no node modules", () => {
  Reflect.set(process, "getBuiltinModule", undefined);

  expect(resolveModelResourcePath("/models/model.json")).toBe(
    "/models/model.json",
  );
});
