---
"@wazootech/worlds-cloudflare": patch
---

`D1RdfjsStore.matchAny()` no longer reads far more than it needs when other graphs of a world hold many facts about the same subjects or objects. It compares the two with short counts, and reads that graph's facts instead if that is cheaper.
