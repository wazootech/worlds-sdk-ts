import type { ShaclViolation } from "@/shacl/shacl-errors.ts";

/** CommitResult is what one commit reports back. */
export interface CommitResult {
  /**
   * commitId names the commit in provenance and history, for example in
   * stateAt. It is absent when the commit changed nothing or the store does
   * not report commit IDs.
   */
  commitId?: string;

  /**
   * warnings are the commit's new SHACL results at `sh:Warning` or `sh:Info`,
   * which don't block it. Absent when there are none or the store doesn't
   * check shapes.
   */
  warnings?: ShaclViolation[];
}
