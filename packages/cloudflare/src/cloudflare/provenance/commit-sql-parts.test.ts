import assert from "node:assert/strict";
import { test } from "node:test";
import { groupLists, MAX_LIST_LENGTH, packLists } from "./commit-sql-parts.ts";

test("provenance: packLists keeps every item in order, in lists D1 accepts", () => {
  const items = Array.from({ length: 7 }, (_, i) =>
    String(i).repeat(MAX_LIST_LENGTH / 3),
  );
  const lists = packLists(items);
  assert.deepEqual(
    lists.flatMap((list) => JSON.parse(list) as string[]),
    items,
  );
  assert.equal(lists.length, 4);
  assert.deepEqual(packLists([]), ["[]"]);
});

test("provenance: groupLists stays inside D1's parameters, and needs no statement for no items", () => {
  const items = Array.from({ length: 33 }, () => "x".repeat(MAX_LIST_LENGTH));
  assert.deepEqual(
    groupLists(items).map((group) => group.length),
    [16, 16, 1],
  );
  assert.equal(groupLists(items.slice(1)).length, 2);
  assert.deepEqual(groupLists([]), []);
});
