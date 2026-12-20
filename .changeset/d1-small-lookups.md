---
"@wazootech/worlds-cloudflare": patch
---

Looking up a subject or an object reads about as many D1 rows as it returns, not every quad in the world, when an index finds it within one page (1,000 rows). Larger matches are read as before, plus at most one page of work.
