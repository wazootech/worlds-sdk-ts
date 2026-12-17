export const EXECUTE_SPARQL_TOOL_DESCRIPTION =
  "Execute a SPARQL query against the knowledge graph. Defaults to read-only queries (SELECT, ASK, CONSTRUCT, DESCRIBE). Use bounded SELECT queries to discover classes and predicates when the schema is unknown.";

export const ENTITY_RESOLUTION_TOOL_DESCRIPTION =
  "Resolve, look up, merge, and count canonical entities across sessions. " +
  "Use resolve to map a candidate name (optionally with an embedding and " +
  "session-scoped URN) to a stable canonical entity ID, absorbing aliases " +
  "like 'Mel' vs 'Melanie' automatically. Use merge to fold sourceId into " +
  "targetId: targetId is kept with both alias tables, and sourceId is deleted.";

export const SEARCH_WORLD_TOOL_DESCRIPTION =
  "Perform semantic and keyword search across entities, predicates, and facts in the knowledge graph.";

export const IMPORT_RDF_TOOL_DESCRIPTION =
  "Import RDF graph triples into the knowledge base.";

export const EXPORT_RDF_TOOL_DESCRIPTION =
  "Export RDF graph triples from the knowledge base in requested serialization format.";

export const REINDEX_WORLD_TOOL_DESCRIPTION =
  "Rebuild derived search structures from the durable graph. Use for repair, audit, or bulk-import completion; ordinary imports use incremental projection.";
