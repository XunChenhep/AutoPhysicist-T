# Idea reading coverage and report repair (2026-09-22)

This change follows the four-stage blind-author Idea validation for arXiv:2512.01836. It repairs a mechanical reading-binding defect and the presentation of accepted artifacts. It does not change scientific decisions, stage transitions, research budgets, or the accepted checkpoint.

## Actual reading determines retrieval coverage

The frozen Idea directory describes supplied material and preserves its original A/L aliases and digest. It cannot certify what an author read. The decoder now derives `searchCoverage` from the answer's declared reading: `live_receipt_verified` requires an admitted, verified retrieval receipt in that declared set; otherwise it is `supplied_only`. The canonical validators remain in place, including their checks against forged or non-live receipts. Supplied-input completeness and actually read evidence remain separate requirements.

The originally rejected NCC answer was replayed offline using its exact saved prompt, response bytes, and reconstructed original input fingerprint. It passes with its original seven reading declarations and five `reserve` judgments. Its scientific content is unchanged. The already accepted historical live and supplied-only envelopes also retain exact replay compatibility. No policy adoption, budget refund, new model call, or scientific resubmission is needed for this fix.

## Separate Idea reader recipe

Four native artifacts receive the independent `idea-reader-v1` presentation recipe: Idea Generation, Novelty Context Check, Idea Selection, and Research Contract. Other research, Source, Literature and manuscript recipe identities remain unchanged.

The reader puts candidate titles and questions before details, shows the novelty status and unresolved dependency table early, and uses compact identifier lists. Evidence references resolve through the accepted attempt's exact frozen directory to verified bibliographic metadata. A supplied full text may use unanimously matching metadata for the exact same arXiv version; no title is inferred from TeX and no newer version supplies a substitute title. Bibliographic availability never upgrades the author's declared reading or access level.

The accepted target and its assessed-target copy are printed once only when deeply equal; differing copies remain visible. Undelimited mathematical notation remains consistently literal. Explicitly delimited math uses the existing closed allow-list, with unsupported content printed safely. No Greek symbols, operators or scientific meanings are inferred. Unknown scientific fields, adverse findings and nonempty audit issues remain visible.

The frozen display context and its hash are part of the initial claim, final manifest, request binding, duplicate detection and current-recipe comparison. Rehashing a changed final snapshot cannot replace the initial one. Existing reports remain readable, and an explicit append shares the existing authority-wide presentation attempt limit.

## Verification boundary

The repaired PDFs are built locally from the immutable revision-75 checkpoint. The validation copy preserves all 64 prior presentation files and appends each new report as attempt 2, using the existing presentation service and actual TeX compiler. Accepted JSON and the scientific session remain unchanged. Original answers, old PDFs and the running validation service remain available.

These checks establish mechanical correctness and improved readability, not publication readiness. The accepted contract is still provisional and its scientific dependencies remain unresolved. No later phase is started by this repair.
