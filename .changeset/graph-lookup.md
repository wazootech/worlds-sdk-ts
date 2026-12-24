---
"@wazootech/worlds-cloudflare": patch
---

Reading a graph on D1 looks it up by index first, so finding out whether it holds a quad no longer reads the whole graph or world. In a shared database, a graph name that other worlds use for 1,000 quads or more can still read all of this world.
