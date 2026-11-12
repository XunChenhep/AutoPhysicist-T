# v4.1.7 — uncontracted execution-output reading compatibility

Scope: repair the reading layer in `<project-root>`, without changing the original English UI, machine workflow, model capacity, allowances, execution scanner or accepted scientific records. No new scientific task, program run or model call is part of this maintenance.

## Minimal repair

- Only nonempty string output identities participate in duplicate-identity checks. Exact null denotes an uncontracted file; absent, numeric, object, empty or whitespace-only identities remain invalid.
- Every supplied complete text, including uncontracted and empty text, retains exact SHA-256 and byte-length validation. Absent text for binary files does not create an invented text read.
- Uncontracted files are not contracted-output reading units, but remain in the original receipt and the complete context projection. They still occupy actual context bytes. No file is silently dropped, no evidence hash is rewritten, and no scientific summary or positive claim is synthesized locally.
- Execution inventory is unchanged. Directory traversal, link checks, output safety limits, the reserved `.engine` namespace and archive capture retain their existing behavior.
- Existing prepared requests and recorded reading identities remain unchanged. Fixing an unprepared request does not consume a model call, reset an allowance, repeat a computation or accept Program Execution/Computation Review.
