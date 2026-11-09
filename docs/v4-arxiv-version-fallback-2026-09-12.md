# Bounded arXiv version-resolution repair

Scope: a maintenance repair under charter 4.1.4, without new workflow stages,
scientific fields, provider-call quotas, model capacity settings or UI changes.
The previous Research Contract pilot and all other research records stay frozen.

Unversioned exact-source requests first use the existing official Atom endpoint.
A transient transport failure or 5xx may use one official abstract-page metadata
fallback within the same operation's request, byte and time budgets. The complete
page must supply one corroborated exact version through `og:url` and
`citation_arxiv_id`; arbitrary version links, comments and scripts cannot select
it. No guessed v1, unversioned source download, third-party identity inference or
claim that cached official metadata is necessarily globally latest is permitted.
Malformed or mismatched successful Atom responses remain failures.

429 or a still-effective Retry-After defers additional source acquisition in the
operation, including alternate representations and subsequent papers. There are
no hidden retries or newly granted requests. All failed HTTP observations remain
stored; the same deterministic proof parser validates live and persisted results.
Historical successful Atom receipts remain supported without rewriting them.
Direct Source Intake and the full-text connector both reject a download redirect
to another paper, version, unversioned endpoint or representation. Stored source
validation checks the same identity and response-byte binding. Original failed
redirect observations remain available without an admitted source package.

Verification records are in `output/version-fallback-2026-09-12/`. A direct live
acquisition probe is mechanical testing only, not scientific reading or evidence
admitted into a research task. A separate same-seed task will independently use
the ordinary workspace/relay path and stop after Research Contract. Its scientific
author should apply existing charter guidance: a specific physical proposition,
an actual incremental contribution and only the validation genuinely needed.
Neither a new compulsory numerical dependency nor a journal-guarantee gate is
introduced by this repair.
