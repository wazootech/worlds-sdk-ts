---
"@wazootech/worlds-cloudflare": patch
---

Vector search no longer returns the text of a deleted fact. Its vector can stay in Vectorize for a while, or longer when deleting it fails, so search now checks that D1 still stores the fact.
