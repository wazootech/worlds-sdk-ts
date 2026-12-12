import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { ensureColumn } from "./d1-add-column.ts";

/**
 * ensureDirectionColumn adds `quads.o_direction`, the base direction of an
 * RDF 1.2 literal such as "x"@ar--rtl (worlds-cloudflare#138), to a database
 * created before the column existed. The change is additive: the column is
 * nullable, every existing row reads NULL (no direction, as it read before),
 * and no quad id changes.
 */
export async function ensureDirectionColumn(
  connection: D1ConnectionDriver,
): Promise<void> {
  await ensureColumn(connection, "quads", "o_direction");
}
