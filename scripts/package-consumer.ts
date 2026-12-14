// package-consumer.ts calls every exported factory with a real Worlds client, as
// an app would. check-package.ts compiles it against a fresh install, so a
// dependency release whose types break callers fails the check, even while this
// repository's lockfile still holds the older release (#60). It imports the
// built package, so tsconfig.json leaves it out of `bun run check`.
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import {
  createAdministrativeTools,
  createIngestTools,
  createRecallTools,
  createReindexWorldTool,
  createResolveEntityTool,
  createTools,
  EntityResolver,
  WorldsEntityStore,
} from "@wazootech/tools";
import { createExportRdfTool } from "@wazootech/tools/export";
import { createImportRdfTool } from "@wazootech/tools/import";
import { createSearchWorldTool } from "@wazootech/tools/search";
import { createExecuteSparqlTool } from "@wazootech/tools/sparql";

const client = createMemoryWorldsSdk();
const entityResolver = new EntityResolver(new WorldsEntityStore(client));

/** tools holds one result of each factory, so none is skipped as unused. */
export const tools = [
  createTools({ client, entityResolver }),
  createRecallTools({ client }),
  createIngestTools({ client, entityResolver }),
  createAdministrativeTools({ client, entityResolver }),
  createExecuteSparqlTool(client),
  createSearchWorldTool(client),
  createImportRdfTool(client),
  createExportRdfTool(client),
  createReindexWorldTool(client),
  createResolveEntityTool(entityResolver),
];
