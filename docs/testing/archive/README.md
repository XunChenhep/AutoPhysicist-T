# Historical handover assets

These three files are byte-preserved reference copies from the private,
SHA-256-verified September 20, 2026 preservation snapshot. They are historical
evidence, **not current operating instructions or executable test gates**.

- `claude-handover-2026-09-20.md`: the received handover, including claims that
  subsequent source/record inspection narrowed or corrected.
- `harness.mts.txt`: the former synthetic prompt/replay harness.
- `run-harness.py.txt`: the former launcher. Its fixed scratch filename and
  unconditional cleanup make concurrent use unsafe; do not execute it.

Known qualifications:

1. The old harness could print decode/validation failures and still exit zero.
   Its nine policy bindings were not the complete current production set.
2. A synthetic fixture is not a real acquired source, executed calculation,
   independent scientific review, or end-to-end acceptance result.
3. The reported 4,867 passed tests included a separate six-test preflight;
   the main test process also had one failure and returned a nonzero status.
4. The cited historical run inherited its first seven stages. Calculation-Need
   and Programming Plan did execute. Scientific, transport and capacity issues
   must be reported separately; its last five skipped stages are not proof that
   all subsequent work was skipped immediately after Derivation Review.
5. Protocol compatibility constrains historical sessions, but versioned
   interpreters/extensions are alternatives to discarding historical records.

Complete audit reports, former patch packages, logs, sandbox copies and research
records are retained in the **private** backup, not published in this repository.
See [the preservation baseline](../maintenance-baseline-2026-09-20.md).
