# Worlds project goals

Kept with [`project-goals`](https://github.com/wazootech/wstack/blob/main/skills/project-goals/SKILL.md). A person owns the
targets; an agent may update a baseline it measured.

## The whole project

**A developer's agent stores a fact, gets it back exactly, sees where it came
from, and corrects it, and the developer comes back to do it again.**

Targets and kill rules for activation, retention and payment are in the
private
[Failure Engineering Scorecard](https://github.com/wazootech/brain.wazoo.dev/blob/main/wiki/Failure_Engineering_Scorecard.md).
They outrank every measure below. Nothing in the API or console records those
events yet, so someone has to read them from account and world records.

## Each part

| Part          | Success is                                           | Check                                                 | Baseline, 2026-12-28                                                            |
| ------------- | ---------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| SPARQL engine | No query costs more, and W3C suites pass             | `bun run ci` in `sparql-engine`                       | 61 scorecard cases unchanged                                                    |
| SDK and tools | Tests pass, and published packages install and run   | `bun run ci` here                                     | 522 SDK and 167 tools tests pass                                                |
| Stores        | Every store passes the shared tests                  | `bun run test` here                                   | 245 SQLite and 644 D1 tests pass                                                |
| Worlds API    | A new user's journey works, and production is `main` | Write, correct, search, `/health` `gitSha`            | Passed by hand, locally, at `d2e3363`; `d2e3363` is live                        |
| Agent value   | Agents pass more tasks with Worlds than without      | [wazoobench](https://github.com/wazootech/wazoobench) | No public number yet ([#39](https://github.com/wazootech/wazoobench/issues/39)) |

## Not measures of success

- **npm downloads.** Each recent `worlds-sdk` version gets a few hundred a
  week, also old ones, which suggests automation. Don't read it as users until
  someone shows what it counts.
- **Merged pull requests, test count, green CI.** They show work and safety, not
  that anyone was helped.

## Open

- No measure yet for the connector, the console or the CLI.
- No latency target for the hosted API. One experiment timed a simple question
  at about 0.13 s, of which about 0.075 s was the trip
  ([findings](https://github.com/wazootech/wazoobench/blob/main/docs/runs/2026-12-26-local-vs-hosted/FINDINGS.md)).
