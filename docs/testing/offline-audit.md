# Offline protocol audit: trusted mechanics, not scientific validation

This maintained tool replaces the temporary copy-in/copy-out harness for **new** offline checks. The original Claude scratchpad is historical evidence and must not be overwritten or executed automatically. No production source, schema, quota or UI is changed by these tools.

## Scope and limits

- The supported set is **23 API author stages**, including Source Digest, Source Formula Ledger and Literature Survey, through Final Report, excluding local Reference Intake and Program Execution. `OFFLINE_AUDIT_STAGES` is the explicit capability list. Unsupported stages fail explicitly rather than silently using another protocol.
- **Reference Intake is local, not an API author stage.** The Source fixture constructs a tiny synthetic TeX package with the real byte-preserving package builder and local intake function, entirely in memory. It does not submit an upload, call a provider, persist a session or prove real controller admission. The CLI deliberately rejects `reference_intake` rather than pretending to test an author's reply there.
- Source/Literature use a separate synthetic `q=2r` source fixture. Hypothetical upstream Digest/Ledger rows are built with current native production prepare/decode/validate functions, not old hand-built complete-ledger answers. The initial Literature scenario has **no external candidates and no retrieval**; an honest limited survey is acceptable, never evidence of a zero-hit search or novelty clearance. Retrieval, operator-evidence admission and tool-follow-up are not covered by this scenario.
- Idea through Final Report still use the existing synthetic `q=2r` research fixture, with synthetic Source identity receipts added so native subject-reading semantics are represented. **Neither fixture's upstream artifacts have been accepted through a real controller run.** The 23 packets are independent protocol scenarios, not a connected end-to-end run or evidence of scientific success.
- The tool calls the real `manualResearchProtocol.prepare`, `decodeManualResearchResponse` and `manualResearchProtocol.validate`. It does not call a provider, perform retrieval, run a research program, or submit anything to a session.
- Its exact scope is `gateScope: "prepare_decode_protocol_validate_only"`; every report states `controllerAcceptance: "not_tested"`. The controller has additional prepared-input, materialization, Final Report body, derivation-final-review and durable-transition checks. Passing this tool is **not actual stage admission**.
- All 13 current creation policy bindings and fixed model capacity are included. A separate test compares their exact names and values against an actual offline public-creation/controller request. This checks current binding parity at Source Digest, **not** every stage/history/allowance projection.
- The budget is a labeled synthetic initial-request scenario, not a production session's remaining allowance. Correction, transport recovery, tools, large-context pressure, exhausted budgets, independent review, full reading receipts and figures remain future coverage.
- A passing synthetic reply is not a scientific result, full workflow acceptance or journal-level certification. The tool never writes a research journal.

## Running (PowerShell, from the project root)

Use the project's already installed local runtime, never `npx`, the historical Python runner or a live API endpoint:

```powershell
node server/node_modules/tsx/dist/cli.mjs server/tests/offline-audit/cli.mts idea_generation
```

This prints a machine-readable JSON report to stdout. Generation-only success has `replay: "not_requested"`; it is **not** an accepted answer.

To save a packet and then replay a blind author's answer, first choose an existing, dedicated audit-output directory outside source/session storage. Suggested location: a new subdirectory of ignored `.codex-tmp/offline-audit/`. Destinations must not already exist:

```powershell
node server/node_modules/tsx/dist/cli.mjs server/tests/offline-audit/cli.mts idea_generation --prompt-out "<audit-directory>/prompt.txt" --report-out "<audit-directory>/generation.json"
node server/node_modules/tsx/dist/cli.mjs server/tests/offline-audit/cli.mts idea_generation --answer "<audit-directory>/answer.json" --report-out "<audit-directory>/replay.json"
```

The CLI performs no implicit directory creation. `wx` writes refuse overwrite, including accidental reuse of an answer/source file. Outputs must be different paths. If one output is created and a later write fails, the report on stdout and exit code record failure; already created files are retained, not rolled back/deleted. No fixed runner file is copied to `server/`.

Freeze source files between generation and replay. Compare `codeFingerprint`, `fixtureSha256`, `promptSha256`, `protocolSha256` and `requestBinding`; do not mix a stale answer with a regenerated prompt. The source fingerprint hashes exact local bytes under the documented scope, including the current audit helpers. It is **not** a built-release compatibility check and does not certify source stability during concurrent edits.

## Machine verdict and exit code

| Situation | Report | Exit |
| --- | --- | --- |
| Prompt generated and structured sections parsed; no answer requested | `replay=not_requested` | 0 |
| Real decoder and protocol validator accept an answer | `replay=protocol_accepted`, controller not tested | 0 |
| Honest scientific nonpass (`close_*`, etc.) passes the protocol | `replay=protocol_accepted`, original scientific disposition retained, controller not tested | 0 |
| Missing/malformed required sections or hash/byte mismatch | `structure=failed` | 1 |
| Explicitly requested answer missing/unreadable | `replay=not_run` | 1 |
| Decoder rejects | `replay=decode_rejected` | 1 |
| Scientific validator returns issues | `replay=validation_rejected` | 1 |
| Validator throws | `replay=validator_error` | 1 |
| Unsupported stage, preparation/usage/output error | `gatePassed=false`, concrete `errors` | 1 |

`gatePassed` covers only the named prepare/decode/protocol-validation gate. `scientificDisposition` and `scientificStatuses` are observed labels, not requirements to claim a pass. The CLI has no `allow_failure` or “expected rejection means success” bypass. Negative tests assert the specific rejection and nonzero exit externally.

**Known scope counterexample, preserved by a regression test:** at Final Report, an empty `close_evidence_insufficient` reply can pass the protocol alone while the controller rejects it for lacking an actual report body. The report must therefore say `protocol_accepted` and `controllerAcceptance=not_tested`, never stage-accepted. A later controlled run through normal controller submission is required to establish real admission. This tool does not copy selected controller checks, which would create another drifting validator.

Reports include `protocolFamily` (`native_source_assessment`, `native_literature_assessment`, `research_author` or `unsupported`), all issues, actual complete-prompt bytes and SHA-256, the exact decoded UTF-8 answer's bytes/SHA-256 (without its contents), protocol hash, fixture hash, current policy bindings, fixed capacity, synthetic identity/allowances, code fingerprint and explicit limitations. A missing/unrequested answer has null answer identity. No measured tokens/cost are invented.

Structure checks follow the actual envelope: native Source requires `SOURCE_RECEIPT`, `COMPLETE_SOURCE_CHUNKS`, `ACCEPTED_UPSTREAM_JSON`, `SOURCE_REFERENCE_DIRECTORY`, `READ_MANIFEST` and `RESPONSE_STRUCTURE`; it does **not** invent an `AUTHORITIES` requirement. Literature/research packets require the real native/classic authority section plus reading and answer sections. Source chunk framing is retained and the fixture tests that its underlying file parts reconstruct the exact original TeX. Source/Literature may legally return `advance` while assessments remain unassessed or adverse: protocol acceptance must never be interpreted as a passed scientific review.

The CLI blocks common Node network paths (`fetch`, TCP/TLS/HTTP/HTTP2/UDP and common DNS entry points) before preparing a request. This is an accidental-dispatch guard, **not an OS sandbox or protection against arbitrary hostile imported code**. Do not load untrusted scripts/plugins into this tool. Answers are data parsed by the production decoder, never executed as code.

## Local verification without API access

```powershell
node server/node_modules/tsx/dist/cli.mjs --test server/tests/v4OfflineAuditHarness.test.ts
node server/node_modules/typescript/bin/tsc -p server/tests/offline-audit/tsconfig.json
node node_modules/eslint/bin/eslint.js server/tests/helpers/v4CurrentPolicyRequest.ts server/tests/helpers/v4OfflineAuditHarness.ts server/tests/helpers/v4OfflineSourceFixture.ts server/tests/offline-audit/cli.mts server/tests/offline-audit/deny-network.mjs server/tests/v4OfflineAuditHarness.test.ts
```

Tests cover the 23 generated packets; Source/Literature first answers, missing required slots, duplicate-key/invalid JSON and honest unresolved assessments; actual Source section parsing and exact source preservation; genuine protocol-accepted and rejected replies; honest scientific closure; the protocol/controller Final Report counterexample; answer identity; missing answer files; real CLI exit codes (including all three Source/Literature author stages and rejection of local Intake); non-overwrite behavior; explicit output persistence; no runner injection; network blocking; and controller policy parity. Controller/store artifacts exist only in a newly created, path-validated temporary test directory; provider dispatch is forbidden by a stub and asserted to remain zero.

This suite is discovered by the existing server test glob. Do not change historical fixtures or tests to acquire current policy bindings implicitly. Extend coverage with named scenarios and explicit failures; do not silence a fixture defect by removing a policy or weakening a production validator.
