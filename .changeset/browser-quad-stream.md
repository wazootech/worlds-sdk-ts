---
"@wazootech/worlds-sdk": patch
---

Browser bundles of the SDK, SHACL, memory and RDF/JS entry points no longer
need a `node:events` polyfill. Transaction methods return the input stream for
completion and error events. Consumers can import the `ImportEvents` type from
`@wazootech/worlds-sdk/quad-store`.
