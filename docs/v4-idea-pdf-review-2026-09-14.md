# Idea PDF and actual API run review — 2026-09-14

## Scope and protected checkpoint

This is a generic presentation and author-guidance maintenance pass, not a rewrite of accepted science. Session `v4-42f9c542-9868-40bb-b3b3-640db1d63482` is at revision 58, `data_need_check`, ready and idle, Auto off, no prepared or active request. It has accepted the eight stages through Research Contract using nine actual DeepSeek requests, including two tool requests. No same-stage repair or technical degradation was needed. Five candidates were assessed and I4 + I3 were selected. This maintenance does not advance that session or issue provider requests.

Transport usage is measured separately from scientific acceptance: 970,492 input tokens and 91,734 output tokens across those nine requests; monetary cost is unknown. This does not establish token efficiency or journal-level quality.

## Generic changes

1. Generic research PDFs typeset a narrow, unambiguous subset of bare Latin/unit superscripts and subscripts such as `z^2`, `z_h`, `C_s^2`, `e^{-A(z)}`, and `GeV^2`. Explicitly delimited safe math remains supported. The renderer does not rename variables, infer fractions, convert prose names to Greek symbols, or interpret arbitrary code. Ambiguous plain notation remains literal rather than being scientifically guessed.
2. A fully recognized, hash-matching native Idea audit envelope no longer repeats the entire raw/merged JSON in the main PDF body. The scientific fields appear first; an audit appendix preserves author action, reading declaration, reason, issues, boundary, quarantine, and exact raw-text identifiers/hashes/byte counts. Complete originals remain in JSON/TXT. Unknown or malformed audit-like data is rendered in full, not suppressed.
3. A generic-research-only rendering recipe suffix (`research-reader-v1`) invalidates the old presentation cache without deleting old PDFs or changing Source/manuscript recipes.
4. Four Idea author templates now encourage explicit math delimiters, short complete summaries, and concise operational reasons. These are optional instructions, not new response fields, word-count gates, or extra calls. The original math/scientific contract remains authoritative.
5. Existing Selection/Contract guidance now asks the author to do cheap analytic sanity checks before committing to a prospective contribution, and to justify equivalence before labeling different diagnostic definitions inconsistent. No article-specific constants, local scientific verdicts, new gate, or budget is added.

## Findings that must not be silently edited

- Full-text novelty acquisition failed with HTTP 429. The nine comparison papers in the novelty record are abstract-level. Contract novelty remains provisional; acquisition is not reading or scientific support.
- For the reported denominator `0.0716 - 0.0156 z^2 + 0.006 z^4`, the quadratic in `u = z^2` has discriminant `-0.00147504` and minimum `0.06146` at `u = 1.3`. The real-denominator-pole branch is therefore already excluded at these frozen coefficients. This does not settle other numerator, integral, branch, or regularity questions, but weakens a pole-centered prospective novelty claim.
- Different crossover definitions and stability conditions need not agree. A discrepancy alone is not proof of physical inconsistency without a theoretical equivalence and common assumptions.
- The NCC summary ends with a literal `[truncated]` fragment in the successful provider response itself. The received and accepted records match; the application did not clip it. The complete comparison rows remain. Only future concise-summary guidance changes; this historical text stays unchanged.

These findings concern scientific potential rather than a newly detected mechanical workflow blocker. The frozen current question is not replaced or granted a new pass.

## Verification and delivery

Evidence and the final completion status are recorded in `output/idea-pdf-review-20260914/`. The four PDFs are rendered from the exact accepted scientific artifacts in an isolated presentation root before publication. All 59 pages have been rendered to page images and inspected; page text boundary checks pass. Original records and settings are compared before/after, and the provider dispatch count must remain nine. Updated production PDFs are created through the normal presentation API only after source/build/runtime identity verification and an idle-checkpoint restart.

Engineering tests, actual provider autonomy, scientific support, and journal candidacy are separate claims. The current pass does not certify the latter two.
