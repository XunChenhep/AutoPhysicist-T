// Shared by the engine core M3 injection matrices.

/**
 * Paths added by engine core M3. The writes of engine core M2 code are covered by injectionMatrix*.test.ts (helpers/stageMatrix.ts); the writes
 * that M3 code makes to M2 paths (state.json and call files of tool rounds, continuations, retries, shrink resends,
 * wrap-ups) by injectionMatrixM3PathsA/B.test.ts (review of M3: a path filter alone missed them).
 */
export const M3_WRITE = /rounds\.json|tool-round\.json|outside-text\.md|\/ops\/|versions\/|issues-and-revisions\.md|\/files\/|revision-record|registry\.json|anchor-research-note|user-goal|answer-spliced|append:run\/events\.jsonl/;
