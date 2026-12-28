# Worlds design principles

Apply the ones the change touches. In the pull request, name each one that
changed a decision, and say what it changed.

## The principles

1. **Never accept and drop.** If Worlds can't keep what a caller sent, it
   refuses or says so. It doesn't answer "ok".
   - Failures: a source sent with provenance off was ignored
     ([worlds-api#421](https://github.com/wazootech/worlds-api/pull/421)),
     SHACL warnings were lost (#380), unknown RDF types were mislabelled (#379).
1. **Derived data follows the facts.** Search text, vectors, inferred facts and
   provenance match the facts after every write and delete, also when writes
   overlap.
   - Failures: deleted text stayed searchable (#459, #462,
     [worlds-api#316](https://github.com/wazootech/worlds-api/pull/316)), and
     overlapping writes broke inferred facts and provenance
     (worlds-api#248, #249).
1. **One world behaves the same on every store.** A storage change goes down the
   [layers](../ARCHITECTURE.md#where-a-change-lands), starting with the
   shared tests.
   - Failure: provenance reached the hosted and in-memory stores first.
1. **Bound the work, and say which bound was hit.** Limit rows, time, memory and
   requests. A limit belongs to one user and one kind of call.
   - Failures: a long run of connector limit fixes, and rate limits that users
     shared (worlds-api#431, #432).
1. **Build for a named user.** Park what nobody uses. Don't add a public seam
   for a consumer that doesn't exist.
   - Record: three stores parked, and the durable-backend seam removed
     ([ARCHITECTURE.md](../ARCHITECTURE.md#parked-backends)).
1. **Measure against the best result, not the last version.** A speed claim
   names what limits it.
   - Record: three engine changes each added a cost elsewhere (sparql-engine
     #413, #417, #420), so a fixed
     [scorecard](https://github.com/wazootech/sparql-engine/blob/main/docs/decisions.md)
     now judges changes.
1. **Claim only what a run showed.** Docs, copy and pull requests say what was
   run, on which version.
   - Failure: a claim audit was out of date three days later.

## What enforces each

A principle with a weak check is work to do. Prefer a test or a type to more
prose.

| Principle | Enforced by                                                                                              | Gap                                                    |
| --------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 1         | Tests of each refusal                                                                                    | Nothing catches a new silent drop                      |
| 2         | Per-store tests, such as `deleted-text.test.ts`                                                          | No shared case deletes a fact and then searches for it |
| 3         | `run*ConformanceSuite` and `runParitySuite`                                                              | Only for behaviour that has a shared case              |
| 4         | Limit tests in `worlds-api`                                                                              | No rule makes a new route declare its limits           |
| 5         | Review                                                                                                   | Judgment                                               |
| 6         | `bun run scorecard` in `sparql-engine`                                                                   | Stores have a benchmark gate only in `packages/sqlite` |
| 7         | [`empirical-research`](https://github.com/wazootech/wstack/blob/main/skills/empirical-research/SKILL.md) | Judgment                                               |

Kept with [`design-principles`](https://github.com/wazootech/wstack/blob/main/skills/design-principles/SKILL.md). A person approves changes.
