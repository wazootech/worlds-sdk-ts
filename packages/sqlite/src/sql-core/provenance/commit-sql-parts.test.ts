import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { groupLists, MAX_LIST_LENGTH, packLists } from "./commit-sql-parts.ts";

test("provenance: packLists keeps every item in order, in lists D1 accepts", () => {
  const items = Array.from({ length: 7 }, (_, i) =>
    String(i).repeat(MAX_LIST_LENGTH / 3),
  );
  const lists = packLists(items);
  assertEquals(
    lists.flatMap((list) => JSON.parse(list) as string[]),
    items,
  );
  assertEquals(lists.length, 4);
  assertEquals(packLists([]), ["[]"]);
});

test("provenance: groupLists stays inside D1's parameters, and needs no statement for no items", () => {
  const items = Array.from({ length: 33 }, () => "x".repeat(MAX_LIST_LENGTH));
  assertEquals(
    groupLists(items).map((group) => group.length),
    [16, 16, 1],
  );
  assertEquals(groupLists(items.slice(1)).length, 2);
  assertEquals(groupLists([]), []);
});
