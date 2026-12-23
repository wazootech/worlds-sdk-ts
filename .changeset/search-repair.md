---
"@wazootech/worlds-cloudflare": patch
---

A failed repair of a lost search index no longer blocks the database. Facts stay readable, search and writes say that the index is being rebuilt, and the next try comes after 1 minute instead of 10. An index that an older version created without filling it is now noticed.
