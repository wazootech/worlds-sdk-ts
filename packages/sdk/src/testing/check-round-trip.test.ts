import { expect, test } from "bun:test";
import { createMemoryWorldsSdk } from "@/memory/mod.ts";
import { checkRoundTrip } from "./parity-checks.ts";
import { rdfStarWorld } from "./parity-fixtures.ts";
import type { WorldsSdkFactory } from "./parity-types.ts";

/** ExportEdit changes the N-Quads text the second store exports. */
type ExportEdit = (nquads: string) => string;

/**
 * secondExportEdited builds a candidate whose second store, the one holding
 * the re-imported export, passes its serialized export through edit.
 */
function secondExportEdited(edit: ExportEdit): WorldsSdkFactory {
  let created = 0;
  return () => {
    const sdk = createMemoryWorldsSdk();
    created++;
    if (created % 2 === 1) return sdk;
    const originalExport = sdk.export.bind(sdk);
    sdk.export = async (request) => {
      const response = await originalExport(request);
      if (response.kind !== "serialized") return response;
      return { ...response, data: edit(response.data) };
    };
    return sdk;
  };
}

/** lines splits N-Quads text into its statements. */
function lines(nquads: string): string[] {
  return nquads.split("\n").filter((line) => line.trim() !== "");
}

const blankWorld = [
  '_:a <urn:p> "x" .',
  '<urn:b> <urn:p> "y" .',
  "<urn:c> <urn:q> _:a .",
  "_:b <urn:q> _:a .",
  '_:b <urn:p> "x" <urn:g> .',
].join("\n");

/** failuresFor runs checkRoundTrip on one world and returns its failures. */
async function failuresFor(
  edit: ExportEdit,
  nquads = blankWorld,
): Promise<string[]> {
  const failures: string[] = [];
  await checkRoundTrip("world", secondExportEdited(edit), nquads, failures);
  return failures;
}

test("checkRoundTrip passes an export in a different order", async () => {
  const reversed: ExportEdit = (text) => lines(text).reverse().join("\n");
  expect(await failuresFor(reversed)).toEqual([]);
  expect(await failuresFor(reversed, rdfStarWorld.nquads)).toEqual([]);
});

test("checkRoundTrip passes an export with other blank node labels", async () => {
  const relabeled: ExportEdit = (text) =>
    text.replace(/_:(\S+)/g, (_match, label: string) => `_:re${label}`);
  expect(await failuresFor(relabeled)).toEqual([]);
});

test("checkRoundTrip fails an export that drops a quad", async () => {
  const dropped: ExportEdit = (text) => lines(text).slice(1).join("\n");
  expect(await failuresFor(dropped)).toHaveLength(1);
});

test("checkRoundTrip fails an export that changes a quad", async () => {
  const changed: ExportEdit = (text) => text.replace('"y"', '"z"');
  expect(await failuresFor(changed)).toHaveLength(1);
});

test("checkRoundTrip fails an export that adds a duplicate quad", async () => {
  const doubled: ExportEdit = (text) => {
    const all = lines(text);
    return [...all, all[0]].join("\n");
  };
  expect(await failuresFor(doubled)).toHaveLength(1);
});

test("checkRoundTrip fails an export that merges two blank nodes", async () => {
  const merged: ExportEdit = (text) => text.replace(/_:\S+/g, "_:same");
  expect(await failuresFor(merged)).toHaveLength(1);
});

test("checkRoundTrip fails an export that moves a blank node's quad", async () => {
  // Swap which blank node `<urn:c>` points at: same lines up to labels, but
  // a different graph shape.
  const world = [
    '_:a <urn:p> "x" .',
    '_:b <urn:p> "y" .',
    "<urn:c> <urn:q> _:a .",
  ].join("\n");
  const moved: ExportEdit = (text) => {
    const all = lines(text);
    const target = all.find((line) => line.includes('"y"'))!.split(" ")[0]!;
    return all
      .map((line) =>
        line.startsWith("<urn:c>") ? `<urn:c> <urn:q> ${target} .` : line,
      )
      .join("\n");
  };
  expect(await failuresFor(moved, world)).toHaveLength(1);
});
