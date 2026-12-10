/** CommitResult is what one commit reports back. */
export interface CommitResult {
  /**
   * commitId names the commit in provenance and history, for example in
   * stateAt. It is absent when the commit changed nothing or the store does
   * not report commit IDs.
   */
  commitId?: string;
}
