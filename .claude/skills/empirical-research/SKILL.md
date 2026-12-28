---
name: empirical-research
description: Judges a new ask or idea for Worlds against its principles and goals, and settles the deciding fact by running code. Use when someone proposes a feature, change, tool or claim, or asks whether Worlds should do or does something.
---

# Empirical research

## Steps

1. **Restate the ask** in one sentence, and who it helps.
1. **Check it against [project-goals](../project-goals/SKILL.md).** Name the
   measure it moves. If none, say so.
1. **Check it against
   [design-principles](../design-principles/SKILL.md).** Name the ones it
   touches.
1. **Find the one fact the answer depends on.** Write it as a sentence that a
   run could prove false. Say what result would change your answer.
1. **Look for prior answers:** issues, `docs/decisions.md` in `sparql-engine`,
   [ARCHITECTURE.md](../../../ARCHITECTURE.md). Treat an old answer as a lead,
   and check its date against `git log`.
1. **Run it.** Use the current code (`git fetch` first), local or test data,
   and never a load test on real infrastructure. For a spike, use
   [`try-it-and-see`](https://github.com/wazootech/wstack/blob/main/skills/try-it-and-see/SKILL.md);
   for another project, use
   [`peer-review`](https://github.com/wazootech/wstack/blob/main/skills/peer-review/SKILL.md).
1. **Give a verdict:** do it, don't, or not yet, with the evidence. "Don't" is a
   good result.

## How sure are you

Say which of these you reached:

1. Someone said so.
1. A line of code shows it.
1. A test or script ran the real code.
1. The running product did it.

A fact that wasn't run is "unproven", not true.

## Numbers

Before you report one, say what limits it and what else it could be measuring,
such as errors, skipped work or a warm cache. Give the run count and the range.
One run is a ballpark, so say that.

## The journey check

Start `pnpm dev --local` in `worlds-api`, then:

```sh
node .claude/skills/empirical-research/journey.mjs
```

It writes, reads, searches, corrects and deletes a fact as a new user would, and
fails on a wrong answer. It only talks to this machine.

Borrowed from [pstack](https://github.com/cursor/plugins/tree/main/pstack):
`prove-it-works`, `explain-the-number` and the evidence ladder in
`blast-radius`.
