---
"@wazootech/worlds-sdk": patch
"@wazootech/tools": patch
"@wazootech/worlds-sqlite": patch
"@wazootech/worlds-cloudflare": patch
---

The packages now need `@wazootech/sparql-engine` 0.6. Some queries return different results with it, such as those with invalid numbers, relative IRIs or annotations: read its [release notes](https://github.com/wazootech/sparql-engine/blob/main/CHANGELOG.md) and check a copy of your data first. If your app installs the engine itself, move it to 0.6 in the same step, so that only one copy is loaded.
