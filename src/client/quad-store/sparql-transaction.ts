import type { WazooSparqlTransaction } from "@wazootech/sparql-engine";
import type { Transaction } from "./transaction.ts";

/**
 * sparqlTransaction adapts a Transaction for a SPARQL engine's
 * createTransaction. Its commit resolves with the CommitResult, which the
 * engine returns with the update, so WorldsSdk.sparql can report the commit's
 * SHACL warnings. A Transaction passed as it is still works, without them.
 */
export function sparqlTransaction(
  transaction: Transaction,
): WazooSparqlTransaction {
  return {
    add: transaction.add.bind(transaction),
    delete: transaction.delete.bind(transaction),
    commit: () => transaction.commitWithResult(),
    rollback: transaction.rollback.bind(transaction),
  };
}
