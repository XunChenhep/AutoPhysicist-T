# Multi-agent validation operating agreement

This is a development/testing agreement. It adds no production research stages,
changes no scientific acceptance criteria and grants no extra model allowance.

## Roles and authority

| Role | Inputs and duties | Prohibited shortcuts |
| --- | --- | --- |
| Coordinator / maintainer | Classify failures, approve scoped fixes, own code integration and release boundaries | Editing an answer or accepted research record to make a test pass |
| Operator | Use normal user actions, deliver exact requests, submit exact replies, observe checkpoints | Hidden database changes, answering for the model, supplying unrecorded scientific hints |
| Blind API responder | Fresh context containing only the actual provider-visible request, authorized attachments and tool receipts | Source code, handover notes, prior builders, expected answers, private audit advice |
| Adversarial auditor | Inspect prompts, validators, evidence lineage, state transitions and test claims | Modifying a running experiment or certifying science from a synthetic fixture |

Only one operator mutates a given session. Only one maintainer integrates changes
to a shared core file set. Agents may investigate independent questions in
parallel; the first research experiment remains a single controlled run.

A name or instruction alone is not an isolation boundary. Prefer restricted
file/tool access for the blind role. When only instruction-level isolation is
available, label it `soft_isolation` and record any extra material accessed.
Subsequent stages and correction calls receive only the context actually supplied
by the engine, not the author's prior agent conversation.

Scientific reviewers receive fresh, appropriate evidence packets. They must not
be the continuing author conversation. Code-aware adversarial auditing and
blind scientific review are separate tasks/contexts, even if they share a model.
Same-model fresh-context review is not independent external journal validation.

## Freeze, observe, repair, replay

1. Preserve the source, runtime records, test assets and known failures. Record
   source release, source commit, test/harness revision and actual service release.
2. Verify the test gate itself. A successful process launch is not a valid reply;
   generation-only is not replay; accepted scientific nonpass is not a crash.
3. Freeze the version for a bounded run. Save request identity, fingerprint,
   original response, rejection diagnostics, allowances and state transitions.
4. Classify an anomaly: provider/transport, request/instruction defect,
   decoder/validator defect, state/recovery defect, fixture defect, or genuine
   scientific insufficiency. Multiple causes may coexist.
5. Preserve the failure before fixing it. Add a reproducing regression check,
   implement a general remedy, and replay before continuing at a legal boundary.
   Do not reset allowances, rewrite accepted artifacts or revive closed sessions.
   An uncertain provider outcome is not permission to resubmit automatically.
6. Record a new version boundary after a fix. A repaired run is useful evidence,
   but is not an uninterrupted no-intervention success for one frozen version.

## Coverage and cost

Use mechanical tests and offline replay first. Audit at a phase boundary or on
an anomaly, rather than adding a second/third model call to every production
stage. Reuse the existing scientific review stages without weakening them.

Begin with one blind simulation, then one bounded real-provider run. Expand only
after resolving confirmed blockers. Eventual coverage must include Source,
native and legacy contracts where supported, available/unavailable materials,
large context, correction and tool follow-up, exhausted allowances, restart and
request identity, real execution, manuscript/PDF presentation and automatic mode.

At least three consecutive no-manual-repair completions on a frozen version and
different inputs are a useful milestone, not a proof of zero bugs. Record which
branches were actually exercised. A manually resumed API run cannot certify
browser controls or autonomous progression. Simulation cannot certify the weaker
real provider's behavior, token consumption, latency or reliability.

## Separate acceptance axes

- **Engineering:** no unresolved technical block in the tested scope, valid
  correction opportunities, bounded recovery, truthful degradation, preserved
  records and final delivery. A preventable technical stop is still a defect
  even when a limited Final Report was delivered.
- **Science:** supported claims, adequate evidence and novelty comparison,
  reproducible calculations, honest negative/conditional results and substantive
  independent review. `manuscript_candidate` is not journal acceptance.
- **Efficiency:** model calls, input/output tokens, cached usage when available,
  fees, elapsed time and manual interventions. Unknown measurements stay unknown.

Required per-run labels include inherited versus newly executed stages, fixture
versus acquired evidence, simulated versus real provider, soft versus enforced
isolation, automatic versus operator-driven progression, and all version changes.
