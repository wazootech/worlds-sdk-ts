---
"@wazootech/worlds-cloudflare": patch
---

Set up a D1 database once. Opening a world used to repeat the whole setup, about 47 calls. It now makes one read, and none once the isolate has seen the database. Pass `databaseKey` if you wrap the binding for each request. A setup that stopped halfway is now finished by the next one instead of refused.
