# Holon registries

A makerspace modelled with the registry pattern from Kurt Cagle's
[Holon Registries: A Proposal](https://theholonicweb.substack.com/p/holon-registries-a-proposal),
in one in-memory world:

- `data.trig` holds a holarchy graph, a registry graph per space, and a scene
  graph. Each person is declared once, in the root registry. A space keeps facts
  that matter only there on a presence node that points back at the person.
- `main.ts` queries one space's view of a person, builds a projection graph,
  derives `holon:admits`, asks an ASK gate who may enter, and uses a core-SHACL
  shape to refuse a move into a space someone prefers not to enter.

```sh
bun run example:holon-registries
```

The article derives admission with a SHACL-SPARQL rule and checks presence with
`sh:sparql`. Worlds doesn't run those yet, so the example uses a SPARQL Update
and an ASK. #374 tracks the gaps.
