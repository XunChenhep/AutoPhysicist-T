# Idea PDF presentation and author guidance

## Generic changes

1. Generic research PDFs typeset a narrow, unambiguous subset of bare Latin/unit superscripts and subscripts such as `z^2`, `z_h`, `C_s^2`, `e^{-A(z)}`, and `GeV^2`. Explicitly delimited safe math remains supported. The renderer does not rename variables, infer fractions, convert prose names to Greek symbols, or interpret arbitrary code. Ambiguous plain notation remains literal rather than being scientifically guessed.
2. A fully recognized, hash-matching native Idea audit envelope no longer repeats the entire raw/merged JSON in the main PDF body. The scientific fields appear first; an audit appendix preserves author action, reading declaration, reason, issues, boundary, quarantine, and exact raw-text identifiers/hashes/byte counts. Complete originals remain in JSON/TXT. Unknown or malformed audit-like data is rendered in full, not suppressed.
3. A generic-research-only rendering recipe suffix (`research-reader-v1`) invalidates the old presentation cache without deleting old PDFs or changing Source/manuscript recipes.
4. Four Idea author templates now encourage explicit math delimiters, short complete summaries, and concise operational reasons. These are optional instructions, not new response fields, word-count gates, or extra calls. The original math/scientific contract remains authoritative.
5. Existing Selection/Contract guidance now asks the author to do cheap analytic sanity checks before committing to a prospective contribution, and to justify equivalence before labeling different diagnostic definitions inconsistent. No article-specific constants, local scientific verdicts, new gate, or budget is added.
