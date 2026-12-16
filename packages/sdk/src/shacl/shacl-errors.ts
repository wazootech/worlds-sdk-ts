/** ShaclViolation is one way in which a write would break a world's shapes. */
export interface ShaclViolation {
  /** focusNode is the node that breaks the shape: an IRI, a `_:` label or a literal's text. */
  focusNode: string;

  /** path is the checked property, written like a SPARQL path without angle brackets. */
  path?: string;

  /** value is the offending value, when one value is to blame. */
  value?: string;

  /** constraint is the local name of the broken constraint, such as `MaxCount`. */
  constraint: string;

  /** shape is the IRI of the broken shape; absent when the shape has none. */
  shape?: string;

  /** message is the shape's `sh:message`, or a description of the constraint. */
  message: string;

  /** severity is the shape's `sh:severity` for a result that doesn't block the write; absent for a violation. */
  severity?: "Warning" | "Info";
}

/** ShaclViolationError rejects a write that would add new violations. Nothing was written. */
export class ShaclViolationError extends Error {
  public override readonly name = "ShaclViolationError";

  public constructor(
    /** violations are the new violations, in no particular order. */
    public readonly violations: ShaclViolation[],
  ) {
    const [first] = violations;
    const more =
      violations.length > 1 ? ` (and ${violations.length - 1} more)` : "";
    const where = first?.path
      ? `${first.focusNode} ${first.path}`
      : first?.focusNode;
    super(
      `The write breaks the world's shapes: ${where}: ${first?.message}${more}`,
    );
  }
}

/** InvalidShapesError rejects a write because the world's shapes can't be used. Nothing was written. */
export class InvalidShapesError extends Error {
  public override readonly name = "InvalidShapesError";

  public constructor(
    /** problems say what is wrong with the shapes, one sentence each. */
    public readonly problems: string[],
  ) {
    super(`The world's shapes can't be used: ${problems.join(" ")}`);
  }
}

/** ShaclLimitError rejects a write whose check would read too many facts. Nothing was written. */
export class ShaclLimitError extends Error {
  public override readonly name = "ShaclLimitError";

  public constructor(
    /** limit is how many facts one check may read. */
    public readonly limit: number,
  ) {
    super(
      `Checking this write against the world's shapes needs more than ${limit} facts.`,
    );
  }
}
