import type { ParityFixture, ParitySparqlCase } from "./parity-fixtures.ts";

const stored = '<urn:alice> <urn:likes> "sailing"';
const missing = '<urn:alice> <urn:likes> "rowing"';

/** lastOperationWins expects one update request to leave its last operation's result. */
function lastOperationWins(
  name: string,
  update: string,
  fact: string,
  present: boolean,
): ParitySparqlCase {
  return {
    name,
    update,
    query: `ASK { ${fact} }`,
    expected: { kind: "ask", boolean: present },
  };
}

/**
 * updateOrderWorld changes one fact more than once in a single update request.
 * A backend that buffers the request into one patch must keep the last
 * operation, whether or not the fact was stored before.
 */
export const updateOrderWorld: ParityFixture = {
  name: "updateOrderWorld",
  nquads: `${stored} .`,
  totalQuads: 1,
  sparql: [
    lastOperationWins(
      "insert then delete removes a stored fact",
      `INSERT DATA { ${stored} } ; DELETE DATA { ${stored} }`,
      stored,
      false,
    ),
    lastOperationWins(
      "insert then delete leaves a missing fact missing",
      `INSERT DATA { ${missing} } ; DELETE DATA { ${missing} }`,
      missing,
      false,
    ),
    lastOperationWins(
      "delete then insert keeps a stored fact",
      `DELETE DATA { ${stored} } ; INSERT DATA { ${stored} }`,
      stored,
      true,
    ),
    lastOperationWins(
      "delete then insert adds a missing fact",
      `DELETE DATA { ${missing} } ; INSERT DATA { ${missing} }`,
      missing,
      true,
    ),
    lastOperationWins(
      "the last of three operations wins",
      `DELETE DATA { ${stored} } ; INSERT DATA { ${stored} } ; DELETE DATA { ${stored} }`,
      stored,
      false,
    ),
  ],
};
