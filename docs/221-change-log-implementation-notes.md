# Change log implementation notes

State of [#221](https://github.com/wazootech/worlds-sdk-ts/issues/221) on
2026-12-04, on the branch `221-change-log`. Nothing here is released.

## Recommendation

Don't ship this as a second log. Provenance shipped after the branch was opened,
and it already records every real change to a world on Cloudflare D1. It lacks one
thing that history needs: what a removed fact said. Add that to provenance, and
keep this branch for its rules and its tests.

## What the branch holds

An in-memory change log for `RdfjsQuadStore`. It is off by default.

- `changeLogEnabled` turns it on. `changeLogStore` can replace the in-memory one.
- `planChangeLogEntries` works out what a commit really changes, before anything
  is written: one `remove` for each fact the store loses, one `add` for each fact
  it gains.
- `InMemoryChangeLogStore` keeps the entries. `asOf` and `asOfSequence` replay
  them into the facts that were stored at a time or after an entry.
- `RdfjsQuadStore.createTransaction` lets a SPARQL engine write through the quad
  store, as `D1QuadStore.createTransaction` does.

Each entry has a sequence number, a transaction ID, a time, the operation, the
fact and its ID, and optionally who wrote it and from what source.

## Rules it follows

- **Net changes only.** A fact that is there before and after a commit has no
  entry, whatever the commit did to it on the way. Importing it again adds nothing,
  and a replace import logs the difference.
- **Commit order.** With the log on, commits of one `RdfjsQuadStore` run one at a
  time. What a commit changes depends on the one before it.
- **Refused writes.** A write that SHACL or the store refuses leaves no entries.
- **Facts without an ID.** An RDF 1.2 triple term has no content-addressed ID. With
  the log on, a commit that holds one is refused before anything is written.
  `preparePatch`, which the SQL storage packages use, refuses it too.
- **Blank nodes** keep the label they have in the store. Exporting a world and
  importing the text elsewhere gives new labels, so the log of one doesn't fit the
  other.

`rdfjs-quad-store-change-log-replay.test.ts` runs random imports and SPARQL
updates, some at the same time and some refused. After each step the replayed log
has to equal the store. `CHANGE_LOG_ROUNDS=2000` makes it longer.

## Limits

- A SPARQL engine without `createTransaction` writes past the log. That includes
  the engine in `createMemoryWorldsSdk`.
- The log covers a world only from its first write with the log on. Facts from
  before are missing from a replay.
- An in-memory store that fails in the middle of a commit keeps what it wrote, and
  the log has none of it.
- This package has no inference. On D1, inferred facts have no provenance either:
  they can be worked out again from the asserted ones, with the rules of today.

## What provenance already covers

This compares the log with provenance in `@wazootech/worlds-cloudflare`
(`src/cloudflare/provenance/`), the only storage package that has it.

| A change log entry needs         | D1 provenance                                               |
| -------------------------------- | ----------------------------------------------------------- |
| Add or remove, real changes only | Yes (`type`, `planD1Provenance`)                            |
| ID of the fact                   | Yes (`quad_id`)                                             |
| Time, writer, source             | Yes                                                         |
| Order                            | Yes (`record_id`)                                           |
| Same batch as the facts          | Yes, for a commit that fits one batch                       |
| Imports and SPARQL updates       | Yes                                                         |
| What a fact said                 | Only while it is stored: the `quads` row with the same ID   |
| Which changes were one commit    | No. They share a time, which two commits can also do        |
| From when the records are whole  | No. Turning provenance on leaves no mark                    |
| Link to the value it replaced    | Yes (`supersedes_quad_id`), which this branch does not have |

A separate log would store every column of a provenance record again, and the text
of every fact a second time. Only the text of removed facts is new.

Starting from the stored facts, undo the records from the newest to the oldest. A
`write` takes its fact away, and a `remove` brings it back. That needs the text of
removed facts and nothing else. A test on a local D1 did this with the published
provenance and a small table of removed facts. It gave back all 216 earlier states
of 12 random worlds, half of them with inference on. The test is not in any
repository.

Two things have to change before provenance can serve as history:

- **Overlapping requests on D1.** A commit decides what to record before its batch
  runs. When another request changes the same fact in between, the record is wrong.
  Both cases were reproduced on a local D1: a delete that left no `remove` record,
  and one new fact with two `write` records. The records have to be worked out in
  SQL, inside the batch.
- **The in-memory store.** Its provenance records every insertion again, also of
  facts that are already there. Undoing such a record would remove a fact that was
  there before. It has to follow the rule D1 follows, and `planChangeLogEntries`
  is that rule.

## Storage cost

Bytes per row with the indexes, measured with 10,000 facts in SQLite, using D1's
own table definition for provenance and for `quads`. The other two tables are
sketches.

| Row                                           | 40-character text | 400-character text |
| --------------------------------------------- | ----------------- | ------------------ |
| The stored fact itself, with seven indexes    | 1,158             | 4,359              |
| Provenance record (today)                     | 236               | 236                |
| Separate change log entry                     | 532               | 979                |
| Removed fact, kept once however often it goes | 274               | 684                |

A separate log pays for every add and every remove. Keeping removed facts costs
nothing until something is removed.

## Steps to finish it

Each step needs the one before it. Versions are published between repositories.

- **`worlds-cloudflare`**: work out provenance records inside the batch. This is
  worth doing by itself, because provenance is live. Risk: it changes the write
  path of every world with provenance, and commits too large for one batch need
  their cleanup rewritten.
- **`worlds-sdk-ts`**: replace this branch's log with an option on provenance to
  keep removed facts, a commit ID on each record, and a way to read a past state.
  Make the in-memory store record real changes only. Put the replay test in
  `@wazootech/worlds-sdk/testing`, so that every storage package runs it. Risk: the
  in-memory change is visible to anyone who counts records.
- **`worlds-cloudflare`**: a table of removed facts, filled from `quads` in the
  same batch as the delete. Add a mark for when recording started, a call that
  erases facts with their records, and the table to `purgeWorld`. Risk: a replace
  import copies a whole world, which counts as rows written.
- **`worlds-api`**: first delete the new table's rows when a deleted world is
  purged, and only then add the setting, a scope for reading history, and the
  routes. In the other order, a purged world leaves its removed facts behind. A
  merge there deploys to production.
- **`worlds-client-ts`**, then `wazoo-cli`, `wazoo-console` and the docs.
- **Other storage packages** (`worlds-sqlite`, `worlds-libsql`, `worlds-postgres`,
  `worlds-indexeddb`) have no provenance at all, so they need that first. The first
  three share the commit code in `@wazootech/worlds-sqlite/sql-core`.

## Decisions for the owner

- **Build it now?** Recommended: only the fix for overlapping requests. Nobody has
  asked for the rest, and it adds a duty to delete.
- **Separate log or part of provenance?** Recommended: part of provenance. The
  separate log stores almost everything twice.
- **Opt-in or on by default?** Recommended: opt-in, per world. The design on #221
  says on by default. That choice is what makes encryption and key custody
  necessary, because every customer's deleted facts would be kept unasked.
- **May removed facts stay readable?** Recommended: only in worlds that opted in,
  with a scope of its own that no key has by default. Deleting a fact has to have a
  second form that also erases its history.
- **What happens to the records of an erased fact?** Recommended: delete them too.
  An ID is a plain hash of the fact, so a short fact can be found by trying values.
  This already matters today: records outlive the facts they describe, and only
  deleting the world removes them.
- **Encryption and keys?** Recommended: none in the first version. Stored facts are
  not encrypted by us either, and with opt-in, erasing can be deleting rows. The
  limit to state is that database backups keep erased rows until they expire. Build
  encryption when a customer wants to hold the key.
- **A hash chain?** Recommended: no. A chain proves something only if its head is
  kept by someone other than us. It also needs all commits of a world in one line,
  and it has to survive erasure.
- **How long to keep history?** Recommended: until the customer erases it or
  deletes the world, counted as storage. Add a limit per world when someone needs
  one. Provenance records have no limit today.
- **Should exports carry history?** Recommended: not in the first version, because
  blank nodes get new labels on import.
