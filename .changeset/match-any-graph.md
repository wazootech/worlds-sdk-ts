---
"@wazootech/worlds-cloudflare": patch
---

`D1RdfjsStore.matchAny()` no longer reads far more than it needs when other graphs of a world hold many facts about the same subjects or objects. Once those outnumber the facts of the graph that was asked for, it reads that graph's facts instead.
