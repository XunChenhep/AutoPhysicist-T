# AutoPhysicist Design Charter

| Field | Governing value |
|---|---|
| Document ID | `AP-CHARTER` |
| Charter version | 2.0.0 |
| Implementation Profile version | 2.0.0 |
| Status | Final specification — implementation adoption pending conformance |
| Effective date | Upon atomic adoption under `AP-CHG-008` |
| Owner | AutoPhysicist project |
| Scope | All production workflow stages, prompts, schemas, routes, persistence, UI controls, and compatibility paths |
| Supersedes | Every earlier charter revision and conflicting implementation-local description upon adoption |
| Change authority | Protocol CHANGE |

This is the final 2.0 specification for the AutoPhysicist workflow. It becomes the governing
contract only through the atomic adoption defined by Protocol CHANGE; before that event it is
the complete migration target and must not be represented as the active implementation
contract. After adoption, when implementation details, prompts, UI text, generated
documentation, and older compatibility paths disagree, this charter takes precedence. The
system design that implements it is documented in `autophysicist-architecture-overview.md`.

The document has five layers, in descending order of authority:

1. **Governing Laws** hold at every stage. No lower layer may create an exception merely by
   restating a law more narrowly.
2. **Normative Protocols** define cross-stage state, authority, repair, persistence, safety,
   and termination semantics.
3. **Stage Contracts** state what each workflow segment owes the next one.
4. The **Implementation Profile** records current executable single-sources and bounded
   operating values. A profile value may change without changing a law, but the profile must
   remain internally single-sourced and versioned.
5. **Rationale and incident provenance** explains why a rule exists. Rationale can motivate
   a requirement but cannot weaken one.

The physical order of sections follows the user-visible lifecycle and then collects
cross-stage protocols; it does not alter this authority order.

An exception is valid only when the higher layer explicitly names the exempted requirement,
the exact scope, the reason, and the postconditions that remain mandatory. Silence, an old
code path, or a compatibility flag is never an exception.

Every new session records the Charter version, Implementation Profile version,
workflow-schema version, and implementation commit under which it was created. A resumed
session remains governed by those versions until an explicit atomic migration adopts newer
ones. Migration preserves immutable artifacts and hashes, names every changed requirement and
gate disposition, and never reinterprets model-authored science locally.

## Normative language and requirement identity

`MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, and `MAY` are normative in the RFC 2119 sense.
Lower-case uses of the same verbs remain normative when the sentence states an engine or
stage obligation. Before 2.0 adoption, every conformance-critical rule MUST acquire a stable requirement ID in
the machine-readable governance registry. Moving text or improving wording must not change
that identity; changing meaning requires the change protocol at the end of this document.

Requirement IDs use semantic namespaces (`AP-AUTH`, `AP-EVID`, `AP-GATE`, `AP-SRC`,
`AP-IDEA`, `AP-DATA`, `AP-DERIV`, `AP-COMP`, `AP-MANU`, `AP-PERSIST`, `AP-STATE`,
`AP-REPAIR`, `AP-REVIEW`, `AP-PROFILE`, `AP-CHG`) and never encode document order. The
registry stores the source anchor and statement hash, owner, auditor or enforcer, enforcement
mode, authoritative artifact or field, downstream consumers, conformance tests, introduction
version, and retirement state. It contains locators and hashes rather than a competing
paraphrase. An active requirement with no owner or enforcement mode is a release defect.

## State and authority vocabulary

These terms are not interchangeable:

| Term | Meaning |
|---|---|
| **Stage** | A user-visible unit of scientific work. A stage may contain several bound internal artifacts or calls. |
| **Gate** | A named decision contract with declared inputs, verdict vocabulary, routes, budget, and exhausted behaviour. |
| **Artifact** | An immutable, hash-addressed saved object with one operational class and explicit provenance. |
| **Authority** | An accepted artifact authorized to govern a named question and use. Authority is use-specific, not global. |
| **Provenance baseline** | An earlier immutable authority preserved for comparison; it is not current truth merely because it is complete. |
| **Current authority** | The newest applicable accepted artifact for the exact question, target signature, and use named by the receiving contract. |
| **Authority bundle** | The exact set of current authorities whose joint presence completes a user-visible stage. |
| **Mechanical acceptance** | The artifact satisfies transport, identity, schema, coverage, and persistence requirements. It says nothing by itself about scientific merit. |
| **Scientific verdict** | A model-authored judgment over declared evidence, such as pass, pass-with-advisories, fail, supported, validated-negative, or inconclusive. |
| **Routing eligibility** | The stored authorities and verdicts permit one explicitly declared transition. It is neither a scientific pass nor publication readiness. |
| **Publication readiness** | A vector of claim validity, reproducibility, novelty positioning, presentation and human clearance, and venue fit. It is never inferred from workflow completion. |
| **Load-bearing** | Failure removes or materially changes a central claim or the minimum publishable project. |
| **Supporting** | Failure weakens robustness or positioning but does not by itself invalidate the central claim. |
| **Optional** | Useful expansion whose absence does not alter the contracted central claim. |
| **Advisory** | A non-blocking finding with a stable identity and an explicit readiness boundary. |
| **Blocker** | A finding that prohibits a named use, claim, transition, or readiness dimension until its closure rule is met. |
| **Human obligation** | A named inspection or metadata task that only a human can close through a hash-bound observation receipt. It is not scientific evidence merely because a human performed it. |

The canonical user-visible lifecycle is:

`Source -> Idea -> Data & Derivation -> Program & Evidence -> Manuscript`

Internal substages and artifacts exist only to make those five handoffs exact. A convenient
file name, navigator position, or generated PDF never substitutes for the required authority
bundle.

---

# Governing Laws

AutoPhysicist is an engine that carries a scientific project from a source paper to a
defensible journal-level manuscript. The engine does not author, interpret, or adjudicate
scientific meaning. It routes, stores, hashes, renders, executes declared predicates, counts,
and refuses. Model-authored artifacts own scientific proposals and verdicts; human receipts
own only the observations and authorizations they explicitly record. Every conclusion is
attributable to the artifact or receipt that carries it. The engine's job is to make sure
that a capable model can finish, that an incapable model fails visibly and resumably, and
that neither can produce a result whose evidence does not support it.

Six laws hold everywhere. Each names its own failure mode, because a law without a stated
failure mode gets optimized away by the next person who finds it inconvenient.

## Law 1 — Authority has a boundary, and every operation has an owner

Scientific claims, equations, data interpretation, derivations, program designs, code,
reviews, repair diagnoses, and repair routes are authored or judged by the selected model.
Local code may store, retrieve, hash, compile, render, execute, inventory, route, count,
and display. It must not invent, rewrite, repair, rank, or silently approve scientific
content. A human may authorize an action or report an observation; neither operation grants
the human receipt authority over an unrelated scientific claim.

Checks belong to exactly one of three classes:

1. **Transport and mechanical validation** verifies objective facts such as file presence,
   process exit status, declared output production, hash identity, enum membership, JSON
   shape, current-call manifest coverage, or successful compilation. It may block the
   transport or transition whose declared precondition it tests.
2. **Declared formal verification** executes a predicate already specified by current
   scientific authority — for example symbolic identity, dimensional consistency, a
   numerical cross-check, a convergence threshold, or a domain constraint — and saves the
   exact inputs, method, and result. Local code may execute and report the predicate but may
   not choose its scientific meaning, tolerance, or consequence. A pass is evidence for the
   declared condition, not a scientific approval. A failure blocks only when the owning
   stage contract declared that predicate load-bearing before execution.
3. **Scientific judgment** interprets evidence, chooses significance, closes a scientific
   risk, or changes a claim or route. It is model-authored and independently reviewable.

Safety, permission, and spend-ceiling controls are operational gates rather than scientific
judgments. They may hold or stop work without claiming that the science passed or failed.
Deterministic formal verification SHOULD be expanded wherever mechanically possible because
it provides independent evidence without consuming model judgment capacity.

An unresolved scientific warning stays unresolved until a later model-authored artifact
closes it with evidence. Local presentation may collapse byte-identical or exactly
normalized duplicate **warnings** and nothing else — it must not invent semantic warning
classes, merge distinct findings, or hide an item to shorten a view — and a compact view
must state the complete count and the artifact path holding the lossless list. Collapsing
one long text behind a disclosure control is a different operation, permitted where a
chapter says so, and it preserves the full text rather than summarizing it.

Every risk, advisory, blocker, and human obligation has a stable identity, affected claim or
readiness dimension, owning gate, required closure evidence, and latest permissible closure
boundary. Renaming it, lowering its severity, or omitting it from a later artifact does not
close it. Only the named owner may close it, by citing the declared evidence.

Two corollaries are easy to violate while believing you are helping:

- **Do not make the model do the engine's work.** Requiring a model to transcribe a long
  hash, restate a value the engine already owns, or re-derive a mechanical fact burns
  repair rounds on its weakest surface. Mechanical echo fields are engine-injected; the
  model authors only the judgment.
- **Do not let the engine make the model's decision by arranging its inputs.** Ordering,
  omission, and framing are decisions. Where two authorities conflict, the conflict is
  surfaced to the model with both sides intact; the engine never picks a winner. A locally
  assembled authority envelope may preserve an earlier artifact and point to later exact
  authorities, but it must label the earlier one a
  provenance baseline rather than a reconciled current state, and the wrapper may record
  paths, hashes, stage ownership, and operational exclusions only. Labelling a stale artifact as current state is how an
  engine picks a winner without appearing to decide anything.
- **Authority has a direction in time.** An immutable artifact is validated against the
  authority snapshot under which it was authored. A later authority does not retroactively
  rewrite it or require it to echo facts that did not yet exist. Later stages receive the old
  artifact as provenance and the newest applicable authority as current state, reconcile the
  two explicitly, and preserve both hashes. A later verdict may supersede an earlier verdict
  for future use, but it may not alter what the earlier artifact said or what evidence it saw.

*Failure mode: an engine that quietly becomes a scientist, usually by way of a helpful
default.*

## Law 2 — Evidence is lossless, and completeness is bounded by declaration

No first-N item, character, equation, citation, file, or evidence limit may silently omit
potentially relevant scientific content. Oversized inputs go through the Artifact Store as
exact hashes, lossless chunks, model-authored state packs, and on-demand reads. Every
fallback split is lossless, hash-addressed, coverage-tracked, resumable, and reassembled
through model-authored checkpoints.

Completeness is relative to a stage's **declared evidence boundary**. It is not a licence
to consume an unbounded corpus, and a bounded boundary is not a defect — it is a
disclosure. A bounded screen that reports itself as bounded is honest; the same screen
reported as exhaustive is a laundering defect.

A summary is navigation metadata, never a replacement for exact evidence. Every handoff
follows the **minimum-complete-authority** rule: include every load-bearing fact,
equation, claim, constraint, unresolved issue, evidence identity, and repair obligation
the receiving stage needs, exactly once; omit stale, superseded, presentation-only, and
byte-identical payloads while keeping their immutable artifacts addressable. Compactness
must never mean scientific omission, and completeness must never mean replaying the whole
session history into every call.

Discovery scope and coverage scope are different things. Historical artifacts stay
discoverable through the immutable catalog; mechanical coverage validation applies only to
the artifacts registered for the current call, and must never require classifying the
whole accumulated session history. Within that scope the obligation is total: a stage that
selects its own reads must classify **every** registered current-call artifact as
inspected or explicitly deferred with a reason. Moving an artifact out of the inline prompt
must never make it undiscoverable or silently omitted.

Evidence maturity is explicit and use-specific; it is not one global ladder. Every
load-bearing evidence-to-use edge declares the conditions required for that exact use — for
example identity integrity, exact acquisition, decoding or locator quality, scientific
validation, independence, or implementation review — and cites the authority satisfying each
condition. Conditions for different uses are not numerically ranked or compared. In
particular, bibliographic identity, equation authority, numerical-input validity,
implementation validity, and uncertainty support have no shared total order.

Stages may omit conditions that the receiving contract marks inapplicable, but they may not
collapse discovery into authority or execution into validation. The same object may be
authoritative for bibliographic identity and non-authoritative for an equation, authoritative
as an input and non-authoritative for an uncertainty model, or validated for one claim and
prohibited for another. Every state change names the evidence that justified it. A derived
artifact inherits the unresolved limitations of every load-bearing parent until an
authorized gate closes them. `claim-supporting` is a use authorization issued only when
every load-bearing edge meets the CEC conditions for that claim; it is not the highest value
of a universal maturity enum.

*Failure mode: a truncation that looks like a summary, and a bounded screen that gets
reported as a complete one.*

## Law 3 — The engine is paper- and subfield-neutral; the science is not in the code

AutoPhysicist's declared support domain is physics. Within that domain, workflow architecture,
prompt templates, mechanical checks, schemas, routing, and default quality gates are
domain-neutral with respect to paper, subfield, model family, observable, and expected result.
A fix must address the
reusable contract or the root failure class. It must not hard-code a paper title, an
identifier, an author, a subfield, a named model, a named observable, an equation family,
a parameter symbol, an expected numerical result, or one source's table or figure layout
into default behaviour.

Domain reasoning is expected from the model at run time, using the submitted source and
retrieved evidence. It must not be smuggled into local fallback text, keyword gates,
hidden templates, or local scientific heuristics. Local code may validate universal
mechanical contracts; it must never use domain vocabulary to accept, reject, rewrite, or
route scientific content.

A concrete paper may be a test fixture, but fixture content stays isolated from production
defaults. A repair demonstrated on one fixture requires a reusable rationale and a
domain-neutral regression test.

Physics-wide quality obligations such as a falsifiable observable, a new physical quantity,
or a quantified constraint do not violate this law. A requirement tied to one named theory,
particle, material, geometry, parameter symbol, dataset, or preferred outcome does. If the
engine later expands beyond physics, those obligations move behind an explicit versioned
discipline profile rather than being silently reinterpreted.

The corollary that gets forgotten: **judge by shape, not by membership.** A rule expressed
as a list of known-bad values will be outgrown by the next value. When a class of input
needs handling, find the property that defines the class.

*Failure mode: a fix that works on the paper in front of you and silently mis-serves the
next one.*

## Law 4 — A rejection must be actionable, and a contract discoverable before it bites

The cost of violating this law is repeated work that looks like model incapacity. A
rejection without the legal contract, exact failed fact, and route to compliance is an
engine defect regardless of task difficulty or prompt length.

Every mechanical validation error returned for repair must carry enough to fix the
artifact in one round: the violated fact, the complete legal-value set for an enum, the
expected shape for a structural field, and the correct value itself for a purely
mechanical fact. Where an enum is large enough that inlining it would be unbounded, the
error may reference the exact schema artifact instead — a locator the author can read is
compliance; a violation with no route to the legal set is not. An error that names a
violation without showing what compliance looks like is a defect in the validator, not in
the author. Defects are reported in a batch, not one per round; the same class of defect
is reported for every site it occurs at, not only the first.

Gates must be discoverable before they are hit. A contract that can only be learned by
failing it converts every author into a probe. Where a vocabulary, a grammar, or a
precondition governs acceptance, it is stated where the shape is described.

Every blocking gate is registered before release with a stable gate ID, class, authoritative
inputs, verdict vocabulary, blocking fields, allowed route enum, automatic-repair budget key
and unit, missing-route behaviour, exhausted behaviour, auditor, validator, and regression
test. A stage that can block but has no complete registry entry is not releasable. The
human-readable registry may be generated, but its machine source and every schema/prompt/type
consumer must share one definition.

Three consequences:

- **Stated but unenforced is worse than unstated.** An author accepted while violating a
  written rule learns the wrong shape and carries it to the stage that does enforce, where
  it fails for a reason it has been actively trained to consider fine. Enforce the rule or
  delete it.
- **The request is self-sufficient.** Everything needed to answer a call travels in the
  call: identifiers, ordering, current selection state, and the reason for a re-entry. A
  correct answer must never require reading a side channel.
- **A re-entry states its reason.** Commanding a stage to redo its work without saying what
  to change wastes the round by construction: the only defensible response is to
  re-author the same thing from the same evidence.

*Failure mode: a loop that looks like model incapacity and is actually a silent
rejection.*

## Law 5 — Ambiguity resolves to the inert action, never the expensive one

When input cannot be interpreted, the engine holds. It does not advance, regenerate,
approve, discard, or spend. Holding costs nothing and is reversible; every other choice
is a decision the engine was not authorized to make.

- A checkpoint's fallback must never be its most destructive branch. If unrecognized input
  reaches the same code path as an explicit destructive command, an accident and an
  instruction have become indistinguishable.
- Holding is not silence. The hold echoes what arrived, states the inputs that actually
  route at this checkpoint, and says plainly that nothing was changed or discarded. An
  operator who cannot tell an inert outcome from a destructive one will not retry safely.
- Where a fallback legitimately carries operator text into a redo, it carries the text. A
  branch that performs the most destructive available action while retaining nothing about
  what was typed is never correct.
- **An inferred intent cannot sign an explicit approval.** Where the engine reconstructs a
  control token from a malformed input, that reconstruction is a convenience for
  reversible steps only. Any branch that records the operator as having explicitly
  approved something must run on what the operator actually wrote.
- **"Advance on anything unrecognized" is not a safe global rule.** Advancing is an
  irreversible commitment at a substantial fraction of checkpoints, including one that
  writes a receipt asserting explicit approval of local execution. The inert hold reaches
  the same two goals — an accident never destroys completed work, and the operator is
  never stuck — without needing a per-checkpoint reversibility proof that would have to be
  re-verified every time a checkpoint changes.

*Failure mode: one stray keystroke destroying a completed, human-approved checkpoint.*

## Law 6 — Route-complete gates yield once; every stop has a bounded outcome

Each scientific validation gate owns an **independent, monotonic automatic-repair budget**.
The current implementation profile permits exactly one automatic upstream scientific repair
per gate per active Research Contract. Persisted counters enforce the limit; operator
discipline, model switching, restart behaviour, and UI wording never do.

A blocker is governed first by its registered class. `gateClass` is the closed enum
`review_verdict | authority_producing | non_substitutable_authority |
hard_scientific_fork | operational_safety`; no alias or additional class
is valid:

| Gate class | Meaning | Exhausted behaviour |
|---|---|---|
| `review_verdict` | Judges an existing scientific artifact. | May carry the failed verdict forward only into paths that do not use the failed load-bearing authority as support. |
| `authority_producing` | Must create the next stage's required scientific authority. | Produces a model-authored blocked/degraded minimal artifact, or terminates without stage advancement when even that cannot be authored. |
| `non_substitutable_authority` | The named authority is constitutive of the next scientific decision. | Holds, repairs, retargets, or closes internally; it never advances by pretending another artifact is equivalent. |
| `hard_scientific_fork` | Chooses between mutually exclusive scientific terminals. | Follows the recorded branch; no caveat may reverse it. |
| `operational_safety` | Protects permission, execution, credentials, isolation, or spend. | Holds or stops without consuming scientific budget. |

A missing or unrecognized route is orthogonal to `gateClass`. Any scientific gate can enter
`route_completion_pending` once and then `paused_missing_route`; those states request route
completion and pause rather than guessing, without changing the gate's registered class.

The current scientific gate inventory includes Novelty Context Check, target-specific Novelty
Recheck, Publication Viability within Research Contract, Data Intake Validation, Derivation
Review, Calculation-Need Check, Computation Review, Evidence Synthesis, Manuscript Review, and the conditional
Verdict Adjudication Gate. The machine-readable
Gate Registry, not this prose inventory, determines membership. Any new blocking stage must
declare the complete registry contract required by Law 4 before release.

On the first route-complete scientific failure, the model returns a structured diagnosis and
one recognized repair route. The engine executes that route automatically once, persists the
packet and counter transactionally, and returns to the originating gate. A failure with no
recognized route is an incomplete verdict, not a spent repair. It receives one bounded
route-completion request. If still incomplete, Auto Research pauses and the run remains
resumable; no scheduler, restart, or legacy alias may bypass that state.

After the registered repair is exhausted:

- a `review_verdict` gate MAY advance with the failed verdict and every stable finding preserved;
- an `authority_producing` stage advances only through a model-authored degraded or blocked
  minimal artifact naming missing inputs, prohibited uses, affected claims, and the next
  legitimate terminal or route;
- a `non_substitutable_authority` gate does not advance. The strict five-candidate board,
  an exact target-specific novelty recheck required by a changed target signature, a complete
  Research Contract authority bundle belong to this class for their named downstream uses;
- Evidence Synthesis's minimum-publishable judgment remains the workflow's hard scientific
  fork: `inconclusive` or an unvalidated implementation cannot enter the submission-candidate
  manuscript route merely by carrying a caveat;
- when even the minimal degraded-artifact call fails mechanically, the run may **end** on a
  locally rendered degraded-state record. That record is a terminal control artifact, never
  downstream scientific authority.

**Carry-forward is a liveness guarantee, not scientific-use permission.** A failed
load-bearing authority may not support a dependent derivation, computation, claim, or
readiness dimension. Downstream work may operate only on independent branches, reconcile the
failure, retarget, or create an explicitly degraded/internal-report artifact. The unresolved
caveat still travels to downstream contracts, Evidence Synthesis, any manuscript candidate,
Journal-Fit Review, and the Final Report. Carrying it never converts failure into a pass.

An explicit operator may nevertheless request **diagnostic traversal** after a registered
scientific repair budget is exhausted, including at a `non_substitutable_authority` gate.
This is control-plane liveness for end-to-end workflow testing and internal closure; it is
not scientific stage advancement and creates no substitute authority. The engine persists an
`operator_forced_diagnostic_continuation` receipt bound to the gate, failed verdict, stable
issue IDs, target signature, and unresolved authority. Every dependent artifact is marked
`diagnostic_only`, the failed authority remains open, and Auto Research may not choose this
route on the operator's behalf. For target-specific novelty, a downstream Claim-Evidence
Contract may be authored only as a diagnostic draft: it cannot activate the Research Contract
Bundle or authorize result-bearing novelty claims. Unless a later API-authored pass closes the
same signature-bound authority, the only truthful terminal is blocked/degraded internal
closure; `submission_candidate_closure`, `submission_ready`, and unqualified journal-level or
strong novelty claims remain forbidden. Retargeting is the recommended scientific route.

The Research Contract declares scientific futility, stop, and retarget conditions before
expensive work. Once no allowed outcome can satisfy the minimum publishable claim and no
registered repair remains, the workflow stops expensive execution and proceeds to the
internal-report terminal. Completing every navigator stage is not a goal in that state.

Counting rules, in full:

- The initial validation does not consume the scientific budget; executing its recommended
  scientific repair does. Reauthoring or rerunning the verdict itself does not create a new
  budget.
- The model-authored `status` is authoritative. Compatibility flags cannot turn a non-passing
  status into a pass.
- Transport failures, timeouts, malformed envelopes, compilation retries, and process
  restarts do not consume a scientific repair opportunity. A fallback model used only after
  such a capability or transport failure remains the same transport attempt. A fallback
  model invoked to change a completed scientific verdict is a scientific rerun and receives
  no new automatic budget.
- Replanning, rerunning, switching models, restarting the application, or revisiting a gate
  never resets a counter, and counters belonging to different gates are never combined.
- A materially new Research Contract resets downstream budgets only when the Target
  Definition declares `targetContinuity=materially_revised_target`, records the exact changed
  novelty-bearing and dependency-graph nodes, and receives any required target-specific
  novelty authority. A wording-only revision is not a new target.
- A repair proves either a changed artifact or genuinely new evidence through hash-addressed
  revision evidence. Reformatting, restating a verdict, or rerunning an unchanged package is
  not a repair and does not consume the opportunity.

Transport-layer mechanical integrity — JSON shape, enum membership, hash identity, and
coverage manifests — has a separate one-round completeness-repair budget per stage run.
After that, failure counts toward the persisted cross-rerun fuse. Transport and scientific
budgets are never combined.

Repeated review of an unchanged evidence fingerprint is not new evidence. A later ordinary
review may close an earlier blocking finding only by citing a changed artifact or new
evidence. A conflict over the same fingerprint enters the single registered Verdict
Adjudication Gate described by Protocol REPAIR; no ordinary rerun or independently sampled
reviewer may act as an appeal. Merely sampling models until one passes is verdict shopping;
the state remains contested and cannot increase publication readiness. The Final Report
records every rerun and model change.

Every `review_verdict` gate supports pass, pass-with-advisories, and fail. Advisories are non-blocking
findings with stable IDs; they consume no budget, trigger no route, and remain visible through
the carried-caveat channel. **A gate whose only passing state requires zero findings is a
design defect.** Advisories never launder blocking findings: anything affecting a claim, a
number, or an evidence obligation belongs in the blocking fields with a route. The schema
single-source enforces that distinction before a live run.

*Failure mode: an unbounded retry loop, a failure carried as if it were usable evidence, or a
gate that terminates by pretending it passed.*

## The quality objective

The workflow is optimized for a defensible journal-level manuscript, not for reaching the
final stage. Two rules make that concrete:

**Verdicts are direction-neutral.** A gate judges the quality of evidence, never the sign
of the result. No gate may lower a verdict because an outcome is negative or null, and no
stage may spin a validated negative toward a positive reading to reach the manuscript
terminal. A robustly validated negative is a first-class publishable outcome, and Stage Contract 4
states what that means for routing.

Direction-neutral does not mean information-neutral. Failure to detect an effect is not a
validated negative unless the precommitted Claim-Evidence Contract defined a scientifically
relevant region and the evidence has sufficient sensitivity, identifiability, coverage,
resolution, implementation validity, and uncertainty control to exclude or materially bound
that region. Underpowered, non-convergent, non-identifiable, missing-data, or unvalidated
results are inconclusive regardless of their sign.

**Ambition is structural, not exhortative.** Live runs demonstrated that urging
significance in a prompt does not change the output class. The ambition floor is therefore
carried by countable obligations, distributed to the chapters that own them: board
composition and capability-question intersection (Stage Contract 2), countable significance
anchors and the target-class enum (Stage Contract 2), the claim-escalation scan (Stage Contract 4), and
the environment-aware feasibility descriptor (Stage Contract 2).

**Each of those obligations names the stage that audits it**, and most of those stages are
model-authored rather than local:

| Obligation | Declared by | Audited by |
|---|---|---|
| Capability-question intersection, board composition quota, source-audit self-declaration | Idea Generation | Idea Report, then Idea Selection |
| Countable significance anchors and the expected-outcome appraisal | Idea Generation | Idea Report ranking; carried into Research Contract |
| `journalTargetClass` membership | Research Contract | local enum check; Manuscript Review audits the finished manuscript against it, Journal-Fit states the venue reality |
| Claim-escalation scan | Computation Review | Evidence Synthesis, which receives the scan result |
| Query-discrimination contract | the search planner | Literature Survey coverage diagnostics, audited by Novelty Context Check |
| Environment-aware feasibility | the capability descriptor's mechanical inventory | Idea Report, against the inventory |

Whether a candidate is audit-class, whether an appraisal is honest, and whether an
escalation is worth the round are scientific judgments; local code cannot decide them
without importing the domain vocabulary Law 3 forbids. Local code's whole share here is
enum membership and structural completeness. An obligation stated with no auditor is the
failure Law 4 calls worse than unstated, and an obligation audited locally by keyword is
the failure Law 3 forbids; naming the auditor is what keeps both out.

Raising ambition raises the
honest internal-report rate at the Evidence Synthesis fork. That is the accepted price of
optimizing for manuscript value instead of completion rate, not a regression.

Any architecture, boundary, handoff, prompt, schema, token policy, fallback, local check,
or interface string that suppresses physically significant ideas, full derivations,
necessary computation, robustness evidence, figures, comparisons, or manuscript depth is a
quality-limiting defect. When one is found — in development, in audit, or in a live run —
it is reported to the operator and removed through a domain-neutral root fix. It is not
worked around silently, kept because it makes the workflow faster, or patched with a
paper-specific exception. Truthfulness, evidence boundaries, safety, provider capacity,
and explicit operator policy remain valid constraints.

## Gate conformance summary

The machine-readable Gate Registry is the executable source for exact IDs and routes. This
table is its normative semantic projection; a disagreement is a blocking release defect.

| Gate | Class | Scientific unlock or terminal |
|---|---|---|
| Exact Idea Board | `non_substitutable_authority` | Exactly five complete candidates unlock candidate novelty screening. |
| Candidate Novelty Context | `non_substitutable_authority` | A complete bounded assessment with explicit standalone and synthesis dispositions unlocks Idea Selection. |
| Publication Viability / Target Definition | `non_substitutable_authority` | A viable, signature-bound Target Definition unlocks applicable target novelty authority. |
| Target-specific Novelty Recheck | `non_substitutable_authority` | Exact-signature `advance` unlocks authoritative Claim-Evidence Contract authoring. Explicit exhausted-budget diagnostic traversal may create only a non-activating diagnostic draft and an internal blocked/degraded terminal. |
| Data Intake Validation | `authority_producing` | Validated named uses unlock their dependent derivation or program branches; blocked uses remain unusable. |
| Derivation Review | `review_verdict` | Passing derivation authority unlocks dependent calculation; failure may continue only toward independent work, repair, retarget, or internal closure. |
| Computation Review | `review_verdict` | Passing implementation evidence unlocks claim synthesis; failure cannot support a submission claim. |
| Verdict Adjudication | `non_substitutable_authority` | Resolves every conflicting stable issue for one unchanged fingerprint or preserves the conservative conflict; it never creates a new repair budget. |
| Evidence Synthesis | `hard_scientific_fork` | `supported` or `validated_negative` may unlock a submission-candidate manuscript; `inconclusive` unlocks internal closure. |
| Manuscript Review | `review_verdict` | Audits claim support and declared class; it may repair or preserve non-readiness but cannot create scientific support. |
| Program Execution Approval | `operational_safety` | An exact receipt unlocks only the exact package and execution context it names. |

Every row inherits the repair and missing-route semantics of Law 6. A change to class,
scientific unlock, or terminal is a Charter change, not an implementation-profile edit.

---

# Stage Contract 1 — Source

**What this segment owes the next:** an exact, hash-addressed representation of everything
the submitted source contains, a separation between what the source states and what it
merely implies, and a screened view of the surrounding literature honest about how far it
looked.

## The source is a seed, not a universe

The submitted paper is a scientific seed and the documentary authority for equations,
parameters, conventions, data, and claims reused from it. It is not a closed universe that limits the new project's
physical question, observables, regimes, theory authority, or comparisons. A downstream stage that
treats the source as the limit of the possible has misread its role.

Three artifacts divide the work and must not be conflated. The **Source Manifest** owns
mechanical bundle facts — paths, hashes, byte counts, and which assets are present but
undecoded. The **Source Formula Ledger** owns source-exact scientific content, transcribed
rather than paraphrased. Its load-bearing distinction is between a relation the source
prints in directly evaluable form and one it prints in a form that is **not** directly
evaluable as printed, because only the second kind imposes an execution obligation
downstream — a numerical procedure, a convergence gate, or a dependency the source never
supplied. Stating that distinction by shape rather than by example matters: unevaluated
integral kernels are the familiar case, but implicitly or recurrence-defined relations,
tabulated or fitted functions, and quantities defined through a trained model all belong
to the same class, and a ledger that recognizes only the familiar case will pass the
others through as if they were closed. The **Source Digest** is the readable
orientation, and it is superseded as an authority the moment the other two exist.

Source authority follows a two-call normal path whenever the complete resolved source fits
the active model budget: one API-authored Source Digest JSON call, followed by one
API-authored Source Formula Ledger JSON call. Mechanical source chunks remain hash-addressed
coverage locators; their existence is not permission to fragment a request that fits. For
resolved TeX, the engine supplies exact, ordered display-environment templates and bounded
inline-math candidates containing mechanically extracted bodies and chunk identities. The
model returns scientific annotations keyed by the supplied template or candidate identity;
it does not have to retype engine-owned source bytes. Local code then joins those annotations
to `id`, `sourceChunkId`, source order, environment kind, and `sourceExactTex`. This join is a
mechanical projection, never a scientific completion: an absent annotation remains visibly
absent or unresolved rather than being guessed. Acceptance checks every engine-owned field
after the join, and legacy full-row responses remain acceptable only when those same fields
match exactly. Prompt wording alone is not a fidelity guarantee. Mechanical chunk assembly
never mixes resolved `.tex/.ltx` parts with non-TeX source text, so a legitimate PDF/text
transcription cannot be counted as an extra resolved-TeX display merely because two files fit
inside the same character budget.

The prompt carries only what the model needs to annotate. Display-template rows sent to the
model carry the template identity, the environment kind, and the exact body; inline
candidates are grouped under their chunk identity, each keeping its complete template
identity, with short surrounding source text attached only where an exact body repeats
inside one chunk. Local code owns every other engine field and copies it from the engine
rows at join time, never from the response. Under the session's pinned source prompt
layering policy the in-prompt manifest is likewise a locator projection: chunk and part
locators, counts, and coverage facts without file or part hashes, with the inventory-only
asset list printed once per source document and the visual-inspection caution kept on every
chunk. Every source part line still carries its hashes, the persisted source manifest and
the digest fingerprint keep the complete hash manifest, and acceptance gates read the
untouched package chunks rather than the prompt text. Sessions without the pinned policy
keep the complete in-prompt manifest their prompts were built with.

If the complete inline source request exceeds the active model's declared input budget, this
segment fails closed with a resumable model-capability error before Artifact Store planning or
semantic context compaction. An API-authored summary of source chunks is not a lossless
substitute for the bytes that authorize a journal-grade Digest or Formula Ledger. A retry may
use a model with a sufficient context window; it may not silently accept a compressed Source
authority merely to keep the workflow moving.

The accepted JSON objects are the scientific authority for this segment. Their TeX and PDF
views are deterministic local presentations. Every model-authored value is rendered
literally and never executed as a TeX control sequence. A Formula Ledger may additionally
show a mathematical preview only for an engine-owned `sourceExactTex` value that has already
passed exact-source fidelity checks and a strict, closed rendering whitelist; the same exact
value is always printed again as inert raw text, and a rejected or unsupported expression is
shown only as raw text. The dedicated Source renderer must not run generic escaped-text math
repair over the document. The renderer is a mechanical projection: every accepted field is
printed, known fields under fixed reader-facing headings and unknown fields under a generic
literal section, and any identifier abbreviated in the body is restored in an appendix map. If
the canonical TeX does not compile, the engine deterministically re-renders the same accepted
JSON with every formula preview replaced by the omitted-preview notice as a sibling
`.nopreview.tex` (literal transcriptions and all other fields unchanged) and compiles that;
the binding then records the sibling as the compiled input, and a sibling that the accepted
binding does not reference is removed once the promoted bundle is committed. A plain local
PDF listing remains the last-resort presentation when no TeX engine succeeds on either
variant. The
presentation pipeline itself never calls the scientific API,
so model-supplied formatting or LaTeX syntax cannot trigger a new scientific call or change
accepted JSON. If the host cannot write either canonical JSON or either local presentation,
the checkpoint cannot be committed and the run reports an infrastructure failure rather than
entering an API formatting-repair loop. Each Source presentation directory also carries a
transport-only binding record with the input-evidence hash, Digest fingerprint, actual
JSON/TeX/PDF byte hashes, renderer version, and any PDFKit fallback marker. A LaTeX-rendered
PDF is bound to the exact bytes actually compiled, never merely to a differently transformed
canonical path. Reuse validates those current bytes rather than trusting paths alone.

JSON serialization or Source-artifact contract recovery is separate from a scientific
validation-gate repair. Source Digest and Formula Ledger each permit at most one bounded JSON
contract retry in one generation attempt. A provider-pending receipt is written before each
call; the raw-response hash and bytes are persisted immediately when the response arrives,
before parsing, and the same receipt is then finalized with parse outcome, complete contract
defects, repair trigger, and accepted-artifact hash. Raw response text is stored only when the
local scanner detects no likely credential signature; otherwise the receipt retains its hash,
size, and a withheld marker. Request headers and credentials are never intentionally written.
Source JSON retry counters are monotonic and separate from every scientific validation-gate or
workflow-backjump budget; the UI must describe this distinction without claiming that every
contract defect is merely JSON syntax.

Source Digest is an independent durable checkpoint. After its JSON, manifest, bibliography,
and local presentations pass their mechanical contracts, they are promoted and bound to an
input fingerprint before Formula Ledger authoring begins. A later Ledger failure leaves that
checkpoint intact; re-entry reuses it only when the topic, notes, complete mechanical source
manifest, artifact status, presentation binding, and required file bytes still match. A new
or unfinished Digest/Ledger run clears every older Ledger pointer before recovery or the
Ledger call, and the new Ledger binding records the exact Digest fingerprint, so no mixed
source epoch can appear.

The accepted Digest hands the Ledger call its orientation sections — formula-ledger
priorities, data and validation anchors, and the calibration/inference audit — copied
verbatim and appended to the Ledger prompt as upstream orientation only. The Ledger's own
complete-source review supersedes them: a disagreement with the digest's applicability,
priorities, or anchors is recorded in source-consistency findings and unresolved material,
never resolved by manufacturing or deleting provenance to match the digest, and no Ledger
contract gate reads the orientation. A recorded applicability disagreement is not a passing
terminal state: the existing Source-ready cross-check still rejects a Digest/Ledger pair
whose calibration/inference applicability and provenance disagree, so the Source stage
stops rather than advancing and the Digest is redone against the complete-source review.
The persisted downstream handoff that carries the
accepted Digest to later stages keeps every chunk and part locator and every bundle-level
coverage fact those stages read, but not the per-file inventory or any content hash; the
persisted source manifest and the digest input fingerprint keep the complete hash manifest.
An existing session's handoff text is preserved as written.

A fitted, calibrated, optimized, estimated, or inferred value printed by the source is a
**source-reported calibration baseline**, not independent validation of either the fit or a
new extrapolation. The Source Digest must disclose whether this authority class is present,
absent, or unclear. The Source Formula Ledger binds every calibrated or inferred parameter,
and every printed quantity or statement derived from it, to one or more explicit provenance
groups. Each group audits the source presence of the objective function, data selection and
range, weighting and error model, optimizer and hyperparameters, initialization, bounds and
convergence rule, and parameter uncertainty or covariance. A partial or absent item remains
in unresolved material with a stable identity; full review of an under-specified source does
not turn that absence into `incomplete_source` and does not close it.

The prompt vocabulary follows the same schema boundary. The six-dimension audit list and the
Source-only schema scope are source-authority-only fidelity rules that the Source Digest and
Source Formula Ledger prompts alone carry. Every downstream stage prompt carries the shorter
source-fidelity subset (source-locator fidelity, transcription completeness,
calibration/inference provenance fidelity, the conditional-use boundary for calibrated or
inferred values, and the downstream schema scope), so a stage that must not declare the Source
schema's audit fields is never handed their vocabulary while still inheriting the disposition,
provenance links, and unresolved tags it has to preserve.

The model declares provenance once, in each provenance group's forward `parameterIds` and
`dependentQuantityOrStatementIds`. Local code deterministically derives the reverse
`provenanceIds` projection on parameters, quantities, statements, and reported table rows;
the model is not asked to maintain two redundant directions. Source-reported tables belong in
`reportedTables`, with one stable identity per scientific row and nested cells, rather than
one top-level quantity identity per cell. Downstream closure therefore ranges over equations,
standalone quantities, statements, and table rows, not formatting-level cells.

Executability has two layers. `executableStatus` preserves the model's scientific
classification: `executable` means the printed relation is directly evaluable once every
named source dependency is supplied; `partial` means some printed relation or required input
is absent or ambiguous; `formula_family` means the source presents a family, implicit rule,
recurrence, integral kernel, learned function, or other relation that requires a separately
specified procedure; and `unreadable` means no faithful expression could be recovered.
`effectiveExecutableStatus` is a mechanical conservative projection used for routing. It
equals the declaration except that any non-empty `missingItems` demotes `executable` to
`partial`. Local code may demote for this explicit contradiction but may never promote a
model declaration. The Ledger also states `baselineReproducibility` and its stable reasons,
so later stages cannot mistake complete source review for a closed numerical baseline.

Direct computational use of such a value means only reproduction of the source baseline
inside its explicitly reported calibration scope. An extrapolative result, or a result whose
precision depends on an unreported calibration element, remains conditional. It can become
load-bearing for a new claim only through separately accepted method and data authority,
uncertainty propagation, and the validation named by the active Claim-Evidence Contract.
Workflow progress, a copied parameter table, or agreement with another curve cannot promote
source-reported precision into validated precision.

An asset present in the bundle but not decoded is inventory-only. No stage may assume a
machine-readable curve exists because a figure file does; the manifest is the only
authority on that. Bibliography and style support text files are decoded and inventoried,
but under the session's pinned source prompt layering policy they are listed in every prompt
chunk as inventory-only support text rather than assembled as source prose; data and code
text files remain source text, and the bibliography itself is extracted separately so exact
citation keys stay available. Style and class files of a multi-file bundle are treated the
same way unless they newly define a command that appears inside a math-mode segment of the
body text, in which case the file stays source text so the command's meaning travels with
its use; configuration files follow a demoted style file only when nothing retained reaches
them. That decision is a mechanical scan of command definitions and math-mode segments, never
a judgement about content. The policy is pinned when a session is created and carried
verbatim through persistence, so persisted chunk identities and digest fingerprints never
shift for a session created under the current definition of its pinned policy. A policy
version may gain a further layering rule; a session created before that rule then rebuilds
its source digest once from the same pinned policy, and sessions without a pinned policy
keep the legacy assembly.

## Literature retrieval preserves the factual status of every call

A successful zero-result query, an HTTP failure, a timeout, a parse failure, and a disabled
provider are five distinct mechanical outcomes. None may be silently converted into
another, and the model alone decides the scientific consequence.

Portable multi-term queries are translated mechanically into provider syntax with every
lexical unit preserved and explicitly conjoined. Adapters must not reinterpret a precise
phrase as a broad implicit-OR search, drop terms, add synonyms, or choose relevance
locally. Because every term is preserved and conjoined, the search planner **must** use
the smallest scientifically discriminative terms for one overlap dimension per query, and
must split orthogonal concepts into complementary queries. This is a contract, not advice:
an over-conjunctive plan silently converts a coverage limitation into an apparent absence,
and the rule that sparse results are never evidence of absence is only survivable in
practice if the planner is bound to it. It is audited where its cost lands — the survey's
coverage diagnostics carry each executed query with its term count and result count, and
Novelty Context Check, which inherits the absence-of-prior-work argument, judges whether a
sparse return reflects the field or the query. Local code publishes those diagnostics and
judges none of them.

If a provider's primary API times out, rate-limits, returns a retryable error, or yields
an unrecognizable envelope, its adapter may use that provider's official public-search
surface for the current run, preserving the exact query, stable record identities,
pagination within the declared bounds, polite cadence, and an explicit transport marker.
It is a transport fallback, never a relevance judgment, and it cannot convert bounded
retrieval into an exhaustive-coverage claim.

Character-encoding normalization in transport fields is presentation repair only. It may
recover titles, provider names, and identifiers from stable metadata; it must not touch
abstracts, claims, overlap judgments, or conclusions.

## The survey owns a citation coverage contract

Literature Survey authors a coverage contract in which each scientific bucket declares its
smallest adequate citation minimum and assigns exact bibliography keys. Manuscript Draft,
Manuscript Review, and Journal-Fit Review preserve and audit that contract. **A long
bibliography file is not a substitute for citations actually used in the manuscript.**

A bucket may only name references carried forward into the staged bibliography. Records
assessed as marginal or excluded stay inventoried with their individual reasons — every
exclusion auditable rather than silent — but appear in no bucket.

Inventory metadata is engine projection; classification is API-authored. In the survey's
reference inventory, the facts already fixed by the candidate pool — every entry's
source-context flag, in both directions, and the fixed label that preserved status carries —
are projected mechanically before the artifact is validated, so a transport slip on a
mechanical field never costs a repair round and never lets a searched record pass as
preserved context. Every non-source candidate's classification is copied verbatim
from the API's own assessment record for that candidate; where no such record exists the
engine leaves the field as the API wrote it and the completeness contract routes the
artifact back for an API repair. The repair request echoes the API's own pre-projection
artifact, and an accepted artifact is never rewritten afterwards. The prompt's candidate
pool carries each identity fact once: an engine-authored note prefix that duplicates a
record's key field is stripped before the pool is printed, and records are printed one per
line with every field intact.

That carry-forward set is also the concise default context for the downstream novelty
screen, while the complete survey and the source bibliography stay available for exact
on-demand reads. Where a survey uses a schema with no explicit carry-forward list, the
complete authored reference set and opportunity fields are preserved mechanically instead
of being silently projected to an empty context. Local code must not invent a substitute
selection: an empty default context produced by a schema mismatch looks exactly like a
field with nothing in it, which is the most expensive kind of silent loss.

## Literature failures implement actionable rejection

The literature stage's strict mechanical contracts carry an explicit obligation: a rejected
survey names the offending candidate numbers, quotes the offending fragment, and states the
accepted grammar. Where a completeness gate can collapse an input to
nothing, it reports the collapse and its cause rather than the empty result. Where the
engine re-runs its own search between attempts, the resulting change in the candidate pool
is part of the rejection, not a silent precondition the author is expected to infer.

A survey that cannot be made acceptable is not retried indefinitely. The stage records the
abort on the persisted session, and one further abort forces the bounded-forward route of
Law 6 with an explicit caveat.

---

# Stage Contract 2 — Idea

**What this segment owes the next:** one finalized research target whose load-bearing
dependencies are all known before anyone starts work, whose novelty claim is honest about
the evidence boundary that produced it, and whose ambition was chosen rather than defaulted
into.

## The board is a real five-way comparison

Each completed Idea Generation board contains **five scientifically distinct candidate ideas — exactly five**,
and every candidate is structurally complete. Five is the declared
comparison set, not permission to pad. A candidate exists only when its scientific question,
central deliverable, load-bearing dependency graph, feasibility judgment, expected-outcome
appraisal, fallback, and retarget trigger are all present. After the bounded repair
opportunity, a board with fewer or more than five valid candidates remains visibly incomplete
and cannot become Novelty Context Check or Idea Selection authority. The engine may count
candidates and verify required fields; it may not invent, merge, split, or rank scientific
content to force the count to five.

Candidates are built as **capability-question intersections** — what the source package
enables, including capabilities the source built but never exploited, crossed with the
numbered survey gaps and defensible field-level questions. The board carries a composition
quota: at least two candidates whose central deliverable is a new physical
quantity, prediction, or comparison with contact to values published independently of the
source; at most one source-audit candidate, which must self-declare its note/comment class
unless packaged as a supporting layer of a larger project.

Candidates must differ materially in the research question, primary observable or estimand,
central deliverable, or scientifically adjudicable central claim — not merely in parameter
choice, plotting convention, title, manuscript framing, or execution route for the same
calculation. A different regime or evidence route counts as scientific distinctness only when
it changes at least one of those load-bearing elements; changing regime or route alone must
never be used to pad the board to five.

Significance is argued with countable anchors — new physical numbers produced, numbered
gaps answered, contact with published reference values — not with adjectives. Every
candidate ends its risk statement with an honest expected-outcome appraisal: the most
likely outcome, that outcome's journal value, and the rough probability of a result that
would surprise the field. A candidate whose most likely outcome is a low-value
confirmation says so plainly.

**Who enforces this.** The capability-question intersection, the composition quota, the
significance anchors, the source-audit self-declaration, and the expected-outcome appraisal
are all model-authored, and all are audited by **Idea Report**, which ranks the board and
must say of each candidate what it is worth and what the strongest argument against it is.
Idea Selection audits them again in choosing, and the surviving obligations travel into the
Research Contract. Whether a candidate's deliverable is genuinely a new physical quantity,
whether a candidate is audit-class, and whether an appraisal is honest are scientific
judgments that cannot be decided mechanically without the domain vocabulary Law 3 forbids
in engine code. Local code checks structural completeness only: five candidates present,
required fields non-empty, each declared class a member of its enum. A local counter that
tried to score the quota would be a Law 1 and Law 3 violation wearing the costume of a
quality check.

Feasibility is judged against the real machine: the capability descriptor carries the
mechanically inventoried execution environment. An honest external-data dependency with a
named route counts as routed while acquisition is On. A requirement for public numerical
data lowers current-mode feasibility when acquisition is Off — it must never lower novelty
or significance, and must never let a routine diagnostic silently displace a stronger
project.

Every candidate also declares the shared canonical
`scientificTargetIdentityProjection_v1`: physical system, regime, research question, primary
observable or estimand, claim boundary, central deliverable, and load-bearing scientific
interpretation. The stable candidate ID is provenance outside that projection. The engine
canonicalizes the projection and deterministically computes its `ideaSemanticSignature`.
Presentation wording, scores, retrieval diagnostics, and non-load-bearing implementation
choices are excluded from the signature; the model does not author or alter the digest.

## Every candidate exposes its dependency graph before selection

Before anything is chosen, each candidate states its central publishable deliverable, every
indispensable source, literature, data, derivation, and computation dependency, each
dependency's current authority and evidence route, the consequence of its failure, a
feasibility verdict, an honest fallback, and a retarget trigger. This is model-authored
scientific planning; local code checks only that the graph is complete and internally
referential.

The point is stated negatively because that is how it gets violated: **a downstream stage
must not discover a foreseeable load-bearing impossibility only at manuscript time, when
the same dependency was knowable at selection time.**

## Novelty is an abstract-level screen and says so

Idea-stage novelty screening is deliberately bounded to titles, abstracts, stable
identifiers, and bibliographic metadata. The automated check
does not select full-text anchors, acquire candidate papers, or inspect paper bodies, and
must never download or read candidate paper bodies in pursuit of exhaustive prior-art
certainty, and an idea's viability, fallback,
rejection, or retargeting is never made conditional on doing so. Unresolved novelty is an
explicit risk advisory, not a reason to read the field.

Fresh retrieval is bounded and the bounds are declared: at most six queries per idea, at
most forty de-duplicated provider-ranked records retained per idea. These are declared
mechanical limits, not local scientific selection, and the screen remains non-exhaustive by
construction. Provider status, page coverage, result counts, termination reason, timeouts,
parse failures, fallback use, and partial completion stay visible as diagnostics. **A
sparse result, a cap-limited sample, a provider failure, or an unavailable abstract is a
disclosed coverage risk and is never reported as evidence of absence.**

The count unit is a canonical primary paper identity, never a provider row or alias. The
current identity scheme is `canonical_primary_identity_v1`: prefer a normalized arXiv
identity, then a normalized DOI, then the remaining normalized stable URL or provider
identity. arXiv URL, arXiv ID, DOI, and provider URL aliases for the same paper count once.
The artifact records the scheme, all retained aliases, the canonical identity chosen for
each paper, and the de-duplicated canonical count. Loading or revalidating the authority
recomputes that count and fails closed on manifest drift.

The model assesses novelty from stable identity, title, abstract, provider coverage, and
retrieval diagnostics only. It names the strongest close-work risks, preserves each stable
identifier with its abstract-level reason for concern, constrains any wording the metadata
cannot justify, and names later human full-text verification as a follow-up. A strong
neighbour, a missing abstract, or non-exhaustive coverage is a disclosed limitation; by
itself it does not set the stage to needs-human-review, create a blocking route, or prevent
selection from advancing. A routed recheck uses the same evidence boundary as the initial
assessment, and an abstract-screened obligation is never represented as full-text
verified. Obligations belonging to a superseded target are carried for provenance until
the model classifies each as current-target or archival-only — an obligation that simply
stops being mentioned has been closed by attrition, which is not a classification.
The contract requires a bounded narrower requery only when one Novelty Context Check
obligation explicitly binds the recovery action to omitted records, a retention cap, or a
truncated provider tail; unrelated prose from separate contract fields is never combined
into a synthetic requirement. When required, the API-authored plan carries that intent in the
structured per-plan `omittedRecordRequery` boolean rather than depending on particular
rationale wording. Older plans that predate the field retain a narrow text fallback for
compatibility; an explicit structured `false` remains authoritative. The marker records
the planned requery, not recovery of every old record and not exhaustive coverage.

The novelty artifact carries its own mechanical completeness: every current candidate ID and
exact `ideaSemanticSignature` covered; structured literature-anchor provenance; retrieval
reliability and coverage; both independent disposition fields defined below; and the
model-authored repair or retarget route when a disposition blocks every declared role in
which the candidate could lawfully be used. `standalone_insufficient` combined with
`constituent_eligible` is a valid synthesis input, not a failed stage and not by itself a
repair obligation. The artifact is bound to the exact board version. Local code may return a
mechanically inconsistent artifact once for repair; it may never collapse the two axes into
one recommendation or decide novelty itself.

Full-text inspection remains legitimate later, as separately contracted theory or equation
evidence — but it belongs to the data path, not to this stage, and prohibiting
first-in-field language is never a reason to manufacture it.

## Novelty records standalone value and synthesis eligibility separately

Novelty Context Check does not overload one recommendation with two different questions. For
every candidate it records both:

- `standaloneRecommendation=advance | reserve | standalone_insufficient`, which states
  whether the candidate can honestly head the final target by itself; and
- `synthesisEligibility=constituent_eligible | companion_only | hard_exclusion`, which states
  whether a scientifically legitimate contribution may survive in a combined target or a
  bounded companion section.

`advance` means the candidate currently has honest standalone journal-level potential within
the declared evidence boundary, independent of how other candidates rank. `reserve` means a
named, bounded repair or additional authority is required before it could honestly stand
alone. `standalone_insufficient` means it cannot honestly head a publishable target within its
current scope although a distinct complementary contribution may remain. Relative priority
among candidates belongs only to Idea Report and Idea Selection and never changes this axis.

Standalone insufficiency, incremental novelty, a close neighbour, or an unavailable abstract
does not by itself imply `hard_exclusion`. Hard exclusion requires a stated reason such as
scientific invalidity, contradiction with accepted authority, an unrouteable load-bearing
impossibility, dependence on an unsupported claim, or absence of a coherent contribution.
Every disposition preserves evidence anchors, prohibited overclaims, coverage limitations,
feasibility risks, and repair or retarget rationale. Local code validates the two enums and
their presence; it never derives one from the other.

Legacy `advance | reserve | reject` records remain immutable provenance. Migration to the two
axes requires a model-authored audit of each candidate; local code must not mechanically map
an old value into a new scientific disposition.

## Selection is synthesis, not sorting

Idea Selection jointly considers the complete five-candidate board, Idea Report, feasibility
authority, and every completed novelty assessment. It does not pick the highest-scoring row.
It emits exactly one finalized research target or explicitly returns `regenerate_required`.
The target is either:

1. a `single` target that preserves one candidate without material scientific revision; or
2. a `composite` target containing the **smallest sufficient set of two or three** constituent
   candidates.

`regenerate_required` is a distinct no-selection decision, not a weak `single` selection. Its
canonical v2 contract uses `selectionMode=none`, `recommendationStatus=not_selected`, empty
selected identity fields, explicit empty constituent and companion arrays, no consolidated
target, and no consolidated-novelty recheck. It may explain why the board fell short, but it
must not retain an audit candidate as a selected constituent. Continuing from this decision
invalidates the selection round and generates a new board of exactly five candidates; it must
not recycle the old board through Novelty Context or Idea Selection.

A single target requires `standaloneRecommendation=advance`,
`synthesisEligibility=constituent_eligible`, a non-blocked load-bearing feasibility judgment,
and exact semantic equivalence between the candidate and final target.

A composite may use a candidate with any standalone recommendation, including
`standalone_insufficient`, but every constituent must be `constituent_eligible`. Each retains
its closest-work anchors, novelty limitations, prohibited claims, dependency risks, human
verification recommendations, and unresolved obligations separately. Selection **must never average away or overwrite a weak constituent's risk**.
A constituent individually close to
prior work may contribute only what its own evidence boundary permits; novelty of the whole
must come from the consolidated target, not from relabelling that constituent.

A composite names the normalized constituent set, a separate presentation order, the
indispensable contribution of each, one
unified scientific question, one primary observable or estimand, one coherent central
deliverable, the integration mechanism, the synergy increment created by the set, and why
every proper subset falls below the same honest publication requirement. Two constituents are
preferred unless a third is genuinely indispensable. **Disconnected parallel projects, thematic bundling**,
score accumulation, independent result stacking, and cosmetic merging
are not synthesis rationales.

The three-constituent ceiling governs the scientific centre of the project. A target needing
more central ideas is insufficiently focused and must be narrowed or regenerated; it may not
evade the ceiling by relabelling central work as a supporting section. Every multi-idea
synthesis requires one bounded novelty recheck after its consolidated target is formalized.
A combination is never novel by construction.

## Companion sections cannot bypass target governance

`companionSections` is optional and contains at most one candidate-derived section. Routine
robustness or sensitivity checks already required by the Claim-Evidence Contract are not
companion sections.

A companion section binds an exact candidate ID and `ideaSemanticSignature` from the current
board. It copies without reinterpretation that candidate's `standaloneRecommendation`,
`synthesisEligibility=constituent_eligible | companion_only`, closest-work anchors, coverage
limits, risk advisories, prohibited overclaims, human-verification recommendations, and every
unresolved obligation; Idea Selection may not reassign any of them. It also declares its
bounded scope, scientific purpose, incremental cost, and removal-test rationale. It remains
non-load-bearing for the research question, primary observable or estimand, central claim,
novelty delta, critical path, minimum publishable package, and `journalTargetClass`.

The removal test is decisive: deleting the section must leave the Target Definition, target
semantic signature, primary claim set, minimum evidence package, and publication-class
rationale unchanged. A section that fails the test is a constituent and counts toward the
one-to-three ceiling. If a companion later becomes central or load-bearing, that is a material
target revision requiring a new Target Definition, target signature, target-specific novelty
recheck, and Claim-Evidence Contract.

## Target identity is signature-bound

Target Definition reuses the same canonical `scientificTargetIdentityProjection_v1` used by
candidates. It separately records the stable target ID, target kind, constituent idea IDs,
and the composite integration mechanism when applicable. Constituent IDs form a normalized
set sorted by stable ID before hashing; presentation order and contribution descriptions are
recorded separately, so reordering alone has no continuity effect. The engine computes a
`scientificTargetIdentityHash` from the shared projection and a
`researchTargetSignature` from that hash plus target kind, normalized constituent set, and
load-bearing integration mechanism. The model authors the fields but never either digest.

Adding, removing, or replacing a constituent, or changing the physical system, regime,
research question, primary observable or estimand, central claim boundary, deliverable,
integration mechanism, or load-bearing interpretation is always
`targetContinuity=materially_revised_target`. Copyediting outside the projection, adding
supporting-only evidence, or changing presentation is `same_scientific_target`.

Every composite receives a bounded target-specific Novelty Context Check after Target
Definition. A single may reuse candidate-level novelty authority only when its target
`scientificTargetIdentityHash` exactly equals that candidate's `ideaSemanticSignature`.
The reuse receipt records the board and novelty-authority versions, candidate ID, both
canonical projections, both hashes, and exact equality; otherwise the single receives the
same target-specific recheck. Every material target revision requires a fresh recheck against
the new signature. Prior search results remain provenance but do not authorize the revised
target.

The recheck records `targetNoveltyRecommendation=advance | reserve | reject` against the exact
signature. Only `advance` authorizes Claim-Evidence Contract creation. `reserve` routes to a
bounded Target Definition repair or narrower selection; `reject` retires that target version
and routes to Idea Selection or Idea Generation. A successful recheck means exact signature
match, completion of the declared bounded metadata screen, classification of every current
obligation as `current_target | archival_only`, preservation of all advisories and coverage
limits, and an `advance` recommendation. It does **not** mean zero risk, exhaustive coverage,
or full-text verification.

## The Research Contract is a versioned authority bundle

The **Research Contract Bundle** is the minimum complete authority passed to Data-Need Check
and every later scientific stage. It is not one prose document. One bundle version contains
three separately immutable components:

1. **Target Definition** — the exact target, semantic projection and signature, constituent
   provenance, minimum publishable dependency graph, feasibility judgment,
   `journalTargetClass`, fallback, stop conditions, and retarget trigger;
2. **Target Novelty Authority** — an exact-candidate-authority reuse receipt or a
   target-specific recheck bound to the same signature, carrying current obligations,
   archival dispositions, risk advisories, evidence boundary, retrieval diagnostics, and
   recommendation; and
3. **Claim-Evidence Contract** — the precommitted claim, evidence, decision, validation,
   stopping, repair, and manuscript-use rules for that target.

From this point onward, an unqualified reference to the `Research Contract` means the active
Research Contract Bundle. A component is named explicitly when only Target Definition, Target
Novelty Authority, or Claim-Evidence Contract is intended.

The bundle status is `draft | awaiting_target_novelty | awaiting_cec | active |
revision_required | retired`. It becomes `active` only when all components are mechanically
complete, all target signatures match exactly, the applicable novelty authority recommends
`advance`, and the Claim-Evidence Contract meets its completion conditions. Any other status
is not downstream scientific authority. The user-visible Research Contract stage is complete
only when the active bundle's required JSON, authorial TeX, compiled PDF, hashes, and binding
record have committed together.

Target Definition binds the selected target to a minimum publishable dependency graph —
nodes, edges, a critical path, unresolved critical nodes, feasibility rationale, scientific
futility conditions, and explicit fallback or retarget routes. It declares
`journalTargetClass=flagship_article | specialized_article | note_comment`. A flagship
article requires at least one genuinely new physical quantity, prediction, constraint, or
structural inference at the centre of its claim set. A reproduction or audit may be
load-bearing supporting evidence but may not head an article-class target without a new
central field-relevant result. Manuscript Review audits the finished candidate against the
declared class; Journal-Fit states venue reality without making an unsupported claim true.

## The Claim-Evidence Contract precommits the scientific decision

The Claim-Evidence Contract is authored after compatible target novelty authority exists and
becomes active before any result-bearing execution begins. It is bound to one
`researchTargetSignature` and one bundle version. It contains:

- primary and secondary claims with stable IDs, exact allowed statements, claim type,
  observable or estimand, scientific regime, evidence IDs, validation gate, and permitted
  manuscript use;
- forbidden novelty, causality, generality, precision, and scope wording;
- for every primary claim, distinct `supported`, `validated_negative`, and `inconclusive`
  criteria;
- a scientifically relevant effect, exclusion region, bound, or equivalent decision
  threshold, with units, uncertainty convention, propagation rule, and required sensitivity;
- evidence requirements with stable IDs, provenance, role
  `load_bearing | supporting | optional`, independence requirement, validation owner, next
  stage, and consequence of failure;
- for data-bearing evidence, analysis role
  `selection | calibration | validation | held_out | not_applicable` and explicit leakage
  constraints;
- falsification tests, robustness or sensitivity checks, and named alternative explanations;
- active and archival novelty obligations, risk advisories, and claim constraints copied
  losslessly from compatible novelty authority;
- stop conditions, scientific-futility conditions, fallback conditions, retarget triggers,
  repair routes, manuscript rules, and the minimum evidence package for the target class.

A decision value that cannot yet be numerically frozen may be
`delegated_before_result_access` only when the active contract names the independent
authority, derivation, or calibration gate that will freeze it. Under the default route the
value must be committed before result-bearing execution begins. A deliberately blinded route
may freeze the delegated value after inaccessible result bytes have been generated only when
the isolation mechanism was itself precommitted and an auditable receipt establishes
`resultAccessOccurred=false` for the model, operator, and every later scientific stage. The
value must in all cases be committed before any result that could influence it becomes
accessible, and it cannot be selected retrospectively to improve an outcome.

The contract is complete only when every primary claim has a load-bearing evidence route,
every evidence ID resolves exactly once, every validation gate has an owner and outcome rule,
decision criteria are frozen or validly delegated before result access, data roles and
leakage constraints are declared, and every upstream novelty obligation is copied without
attrition and classified `current_target | archival_only`. Each `current_target` obligation
has a claim constraint, owner, required closure evidence, and latest permissible closure
boundary; it need not already be closed when the CEC activates. Activation is blocked only
when those governance fields are missing or the risk is incompatible with the Target Novelty
Authority's `advance` recommendation. Every load-bearing failure also has an explicit stop,
repair, fallback, or retarget consequence.
Optional evidence may strengthen the project but cannot silently become a prerequisite after
results are seen.

Post-activation changes have two non-interchangeable routes. A change to the target identity
projection or `researchTargetSignature` — including constituent membership, target kind,
integration mechanism, central claim boundary, or primary observable or estimand — sets the
old bundle to `revision_required`. It requires a new Target Definition, new signature,
target-specific novelty authority, Claim-Evidence Contract, and bundle version; a CEC
amendment cannot bypass that recheck.

A change that preserves the exact target signature but alters a decision threshold,
uncertainty convention, evidence role, data allocation, exclusion region,
validated-negative criterion, or other analysis protocol creates a new CEC version within
the compatible bundle lineage. The prior version stays immutable and records whether result
access had occurred. After any result access, an amendment may only narrow or disclose the
original claims, add evidence, or open a separately identified prospective or confirmatory
analysis; it may not replace the original precommitment or represent a post hoc choice as
precommitted. After result access, a new `validated_negative` decision criterion can support
only a separately identified claim and analysis version using evidence generated or acquired
after the revised protocol was immutably committed, or a pre-registered held-out partition.
Before that commit, held-out results must have been inaccessible to the amendment author, the
operator, and every model or stage capable of influencing the criterion; a hash-bound blinding
receipt proves the isolation and `resultAccessOccurred=false`. Reanalysis of evidence already
exposed before the amendment is retrospective forever: versioning cannot make it prospective,
and it cannot overwrite the original claim classification.

## Risks close by evidence, not workflow progress

The Claim-Evidence Contract owns a lossless risk register. Every load-bearing risk has a
stable ID, origin authority, affected dependency nodes and claims, required closure evidence,
owning gate, latest readiness boundary, and consequence if unresolved. Its model-authored
status is `open_blocking | mitigated_with_scope | closed`; local code validates only identity,
completeness, and lineage.

`mitigated_with_scope` is non-blocking only when the active CEC has formally narrowed the
affected claim, the risk no longer lies on any load-bearing path in the current
minimum-publishable graph, and the mitigation record binds the exact authority hashes and
contract version that justify that isolation. Otherwise it is treated exactly as
`open_blocking`. `closed` requires the declared closure evidence; neither status can be
inferred from stage progress.

A scientific risk closes only when the owning gate cites exact new evidence, satisfies the
declared closure rule, and states the claim scope within which closure is valid. Stage
completion, silence, elapsed time, operator continuation, or a result file never closes a
risk. A human receipt may close a human-only inspection obligation, but substantive human
findings enter as external evidence for the responsible scientific gate to adjudicate.
Evidence Synthesis audits the complete current risk register and verifies the claim scope,
authority hashes, current contract version, and dependency isolation of every
`mitigated_with_scope` entry; it never trusts the enum alone. An unresolved or invalidly
mitigated load-bearing risk makes the affected central claim inconclusive unless that exact
audit proves the publishable claim does not rely on it.

After the bundle becomes active, downstream stages receive the originating idea only as
compact identity provenance. They must not restore its superseded summary, assumptions,
scope, data expectations, or deliverables as current decision authority. Every authority
component records its ID, schema version, creation time, target signature, authoring authority
hashes, and optional `supersedesArtifactId`; later authority changes future use without
rewriting the immutable past.

## Checkpoint conduct at this stage

The idea checkpoints are where an operator interacts most, and they are where Law 5 was
learned. Their conduct is therefore stated explicitly here rather than left to the general
law:

- The board-acceptance checkpoint is an acceptance step, not a selection step. Its
  accepted inputs are stated in its own message, and that message names only routes that
  exist in its own block.
- Unrecognized input holds and changes nothing. Content-free input restates the
  checkpoint. Substantive text that matched no control echoes back with the accepted
  inputs; where a persisted notes channel exists for the redo, the text is carried into it
  rather than discarded.
- A regeneration triggered without a stated reason is a defect at the source of the
  trigger, not at the stage that receives it. Where the engine re-enters generation as a
  revision, the reason travels with it; where no reason exists, the re-entry should not
  have been issued.

---

# Stage Contract 3 — Data & Derivation

**What this segment owes the next:** every load-bearing input either in hand and proven
readable, or explicitly blocked with the claims it blocks named — plus an algebra that
states which of its steps are derived here, which are accepted source premises, and which
are unproved assertions.

## Needs are classified once, and future outputs are not missing data

Data-Need Check classifies every Research Contract evidence obligation as already
available, a pre-existing or model-materializable input, or a downstream-generated
obligation. Its `inputs` contain only material needed **before** derivation or computation, and
future derivation, program, and review evidence is recorded separately and must never be
routed to acquisition as missing data.

It receives the unified Research Contract, the Source Manifest for mechanical coverage, and
the Source Formula Ledger for source-exact content. Where literature evidence or active
novelty obligations exist, it also receives the current Novelty Context Check as the
freshest authority on provider status, coverage, risks, obligation disposition, and
literature-evidence readiness. Older pending statuses remain immutable audit history but
cannot reopen an obligation the current artifact explicitly closed.

An explicit Data-Need recommendation to Research Contract or Idea Generation owns one
independent automatic upstream repair opportunity, registered as `data_need_check` in the
workflow definition. A normal Data Contract acquisition handoff does not spend it.
Only an accepted material revision with an exactly bound Repair Receipt spends the round;
the originating Data-Need verdict is then rechecked after all required Target, Novelty and
Claim-Evidence authorities are current. Its own upstream Target or Idea rebuild cannot
replenish this session-scoped opportunity. After exhaustion, `continue` carries the failed
recommendation and complete inventory into Data Contract without granting scientific-use
permission; Auto Research takes that same caveated path. Only explicit operator `rerun`
authorizes an additional repair, without resetting the automatic counter. An inconsistent
route remains a mechanical hold and spends no scientific budget.

Data Contract preserves every current Data-Need ID exactly once with its purpose,
claim/evidence links, role, input kind, provenance class, and status. The upstream
`expectedFields` and `sourceCandidates` entries are carried verbatim into the corresponding
contract arrays; `extractionRoute` and `fallbackIfMissing` remain exact, and
`validationCheck` remains an explicit contract check. The contract may add refinements but
cannot omit or rewrite those upstream conditions. It receives stage-specific mechanical
projections of the Research Contract rather than duplicated history. Current novelty
closure supersedes historical pending text for freshness only and cannot alter the D-ID
inventory. Requested reclassification is routed upstream, never silently rewritten.
Every requirement also declares an `authorityDependencies` array. It is empty unless the
API explicitly marks the structured dependency
`{artifactKind: "source_formula_ledger", use: "source_variable_mapping"}` for an external
authority that must be mapped into source-model variables. Local code validates and routes
that marker but never discovers it from prose or scientific keywords.

CSV serialization may be requested only for model-authored, already materialized simple
numeric data. Literature, theory authority, equations, future outputs, unresolved
acquisition targets, and prose definitions stay in LaTeX/JSON and are never coerced into a
numeric table by local code.

## Acquisition is a permission, not a trigger

The current UI label `External Data Acquisition` means **External Numerical Data
Acquisition**. It defaults to On and is operator-switchable, but the switch is permission.
Data Auto Acquisition runs only when the Data-Need Check marks at least one
item as needing extraction or model acquisition; available and deferred items are never
reopened merely because the switch is On. The Stage Navigator, manual continuation, and
Auto Research all use that same predicate. Data Contract validation and runtime routing
also reapply it, so `ready_for_intake` cannot skip a mode-permitted acquisition or public
scholarly-authority materialization.

Verified public scholarly literature may provide theory authority, definitions, standard
constants, known limits, and formal premises in **either** numerical-data mode. Scholarly
full-text retrieval is a separate contracted capability governed by exact identity, access,
locator, and validation requirements. The numerical switch governs load-bearing public
datasets only; when it is Off, such datasets cannot be load-bearing.

Acquisition receives a minimum-complete handoff: the authoritative Data Contract, the
Source Manifest, and the Source Formula Ledger, preserving every current D-ID exactly once
and carrying only the linked claim and evidence obligations and the exact contracted
queries. It does not repeat the Source Digest or the full upstream contracts — this stage
executes a contracted retrieval, and re-deriving the project from scratch is not part of
that job.

Retrieval branches by declared input kind: numerical inputs need reproducible payload
locators and data conventions; literature or theory authority needs stable scholarly
identity, full-text access, and exact locators; source material uses the registered source
package before any external retrieval. Exact Research Contract novelty queries take
precedence when linked to the active D-ID.

Search metadata, abstracts, snippets, and provider rankings are discovery aids, not
accepted data **and not full-text authority**. That distinction has one deliberate
exception, and it belongs to the previous chapter: for Idea-stage novelty screening,
title-and-abstract metadata *is* the complete automated inspection boundary, and no
candidate body is acquired. Everywhere on this path the rule is the opposite — the model
explicitly marks the sources selected for a contracted download and the orchestrator
fetches only those. Local extraction may create a checksum-bound text representation for
inspection; it cannot interpret, rewrite, accept, or reject the content. Each public-file
transport has one five-minute deadline and at most three attempts. Only rate limits,
server failures, network/body-read failures, and timeouts receive bounded polite retry;
deterministic client errors terminate immediately. Redirects and `Retry-After` waits share
the same budget, and the acquisition manifest preserves the attempt, delay, status, and
terminal outcome diagnostics.

The pre-download excerpt aid for a direct arXiv or HEPData candidate is bounded the same
way the retry budget is: positionally, never by content. Every source-text window carries
the kind of mechanical detector that produced it. Locator windows (a printed-table block, a
cited source-line number, an explicit sourceCandidate string) are complete and never
capped; heuristic token/numeric windows are the first N per decoded file and the first M
per excerpt entry in document order within a character budget
(`AP_SOURCE_EXCERPT_HEURISTIC_WINDOWS_PER_FILE`, `..._PER_NEED`, `..._CHARS_PER_ENTRY`
override the compiled defaults), and each entry records `heuristicWindowsTotal`,
`heuristicWindowsIncluded`, and `windowCapApplied`. Bibliography files (`.bbl`, `.bib`) are
excluded from the heuristic scan only; HEPData table catalogs are never capped. Because the
e-print bytes are not retained after the call, the complete decoded source text is
persisted under `data-web-search/source-text/<D-ID>/<record>/` and the entry lists it as
`fullTextPaths` with a SHA-256 per file. A record named by several Data-Need items is
fetched once: the bundle carries one entry per record identity (arXiv identifier or HEPData
record) with `dataNeedIds` listing every D-ID and the union of their windows, and the
prompt envelope states this policy (`sourceExcerptWindowPolicy`). Selection among the
windows, and whether any of them is the relevant row, remains the model's judgment.

Acquisition emits one mechanically traceable result per current D-ID. Local validation
checks D-ID coverage, source identity, cross-reference integrity, locator presence, and
transport status only.

## Transport presence is not scientific usability

This distinction is the heart of Data Intake Validation. A load-bearing dataset becomes
usable only after the model records a representative scientific read or reconstruction with
the exact reader, dependency, object locator or schema, observed type or shape, units or
normalization, and hash-addressed evidence. **Path existence, file signature, checksum, and
successful container opening are insufficient.**

Operator or tool materialization probes are discovered losslessly and supplied as
mechanical evidence only. A probe's success never forces local acceptance: the model
inspects every probe, preserves its caveats, and authors the verdict.

Validation applies explicit authority by ownership: Research Contract projections own scope
and claim obligations; the Data Contract owns D-ID requirements and intended serialization;
the Data-Need projection is continuity-only; a source-bound D-ID receives both Source
Manifest and Source Formula Ledger, while an external D-ID with the structured
source-variable-mapping dependency receives only the Formula Ledger for that declared use;
acquisition records and actual payloads own provenance and values. Prose alone never causes
source-authority injection. Where a current D-ID is literature evidence, this stage also receives the newest
Novelty Context Check verdict with its abstract-metadata provenance and risk warnings, and
maps that accepted verdict into D-ID readiness rather than inheriting an older unresolved
result — while never treating an abstract screen as full-text authority. Where a D-ID
separately contracts equation-level or premise-level scholarly evidence, its acquisition
and validation belong to this path, not to the Idea-stage screen.

Complete originals stay in the Artifact Store, and conflicts are routed rather than
overwritten. Exactly one validation record is returned per current D-ID, each preserving
its role and identifying inspected artifacts, accepted evidence, provenance checks,
schema/units/normalization/uncertainty checks, allowed downstream use, and unresolved
issues.

Readiness is expressed only against the active declared scope and its load-bearing inputs.
Supporting or optional gaps stay visible but do not automatically downscope a journal-level
target. A blocked required input is a stated blocker with named affected claims, routed
early — not a silent degradation discovered three stages later. Terms describing the
*shape* of a reduced result — a bounded diagnostic, a full refit, and their kin — are
project-specific descriptions authored by the model, never generic workflow readiness
classes the engine may assign.

A downstream gate may route a reader, representation, locator, units, or materialization
failure directly back here. The model classifies the resulting change as transport-only,
scientific-semantics-changing, or unresolved. Local code may resume at Program Data
Preparation only after a transport-only verdict; a semantics change returns to Derivation
Plan.

## Derivation owns its algebra end to end

Derivation Execution owns equation and convention locking, algebra construction, the
algebra self-audit, and the manuscript-ready derivation, inside one scientific stage. It
receives the complete current source package with its hash manifest, the Source Formula
Ledger, the Research Contract records, accepted Data Intake Validation, and the selected
Derivation Plan. Where validation accepted a scholarly work as equation-level or
premise-level authority, the workflow mechanically resolves that identifier against the
full-text provenance manifest and supplies the registered text; local code neither selects
the work nor interprets it.

Derivation Review receives all of that plus the exact accepted scholarly representations
the derivation used and the current execution. It distinguishes steps derived in the
current work from accepted source premises and from unproved assertions — a distinction no
downstream reader can reconstruct if this stage blurs it.

Because review precedes Calculation-Need Check and Program Execution, it judges whether
required numerical verification is **specified as a complete executable downstream
obligation**. It must not demand a not-yet-executed numerical result, and must not fail a complete
derivation because computation is pending. Computation Review judges executed evidence.

Calculation-Need Check is a bounded authority-producing decision, not an unmetered return
edge. Its `blocked_return_to_derivation` verdict preserves the exact diagnosis and selects
Derivation Plan or Data Intake Validation through the shared Canonical Repair protocol.
It owns one independent automatic repair opportunity; only an accepted target revision and
receipt spend it. After exhaustion, an explicit extra repair never resets that counter.
Continuation may close this blocked branch in an internal Final Report, but cannot pretend
the verdict was `no_calculation_required`, authorize Program Execution, or inherit journal
readiness from an older downstream attempt. The ordinary `no_calculation_required` route
still proceeds to Evidence Synthesis and is not a diagnostic failure.

The self-audit inside Derivation Execution is an author-side quality step. It is never
citable as review evidence by any downstream stage. The Theory Derivation Addendum is
produced only after a passed review and is a manuscript-facing output, not a decision
stage.

Both the Derivation Execution and the Addendum reach every later reader as their
machine-readable JSON twins, which are the canonical authorities; their `.tex` renders are
presentation-class and never enter a prompt. Manuscript Draft receives the Addendum JSON
as the manuscript-facing theory narrative and the Derivation Execution JSON as its exact
algebraic support, and is told that the derivation's own checks are author-side
self-checks while the Derivation Review JSON is the review authority. Computation Review
receives the Derivation Execution JSON alone. A compiled PDF that a review stage attaches
as metadata is represented by a binary stub (file name, byte size, SHA-256) rather than a
missing marker. When a caller registers a presentation render as required and its body
cannot be represented, the pack builder waives the obligation mechanically
(`required=false`, `required_waived=missing_presentation_artifact`) and the call manifest
records the waived ids under `unrepresentedRequiredPresentationArtifacts`; a render is
never an unrepresentable required input.

---

# Stage Contract 4 — Program & Evidence

**What this segment owes the next:** numbers that were actually produced by code that
actually ran, figures that carry content, and one honest judgment about whether a
publishable result exists.

## Execution is a safety boundary, and approval is a receipt

API-authored Python execution is a separate safety boundary from everything else in the
workflow. Auto Research pauses before any local Python syntax or execution process.

Approval is a durable operator receipt bound to the selected program ID; the exact SHA-256 of
every executed path and byte; interpreter and environment identity; command arguments;
working directory; required-input manifest; declared selector views; and allowed execution
capabilities. A change to any bound field invalidates it. The engine verifies the complete
receipt again immediately before process launch. Disabling Auto Research is not approval.
Calling an endpoint is not approval. **A control token the engine inferred from a malformed
input is not approval** — the receipt asserts that the operator explicitly approved this
exact execution context, and only something the operator actually wrote can author that
sentence.

New sessions use a model-visible workspace physically separate from the source repository
and from private application data. File access is real-path confined, credential-like paths
are excluded, and unsandboxed terminal access stays disabled unless the operator explicitly
opts in.

Every program run uses a fresh immutable run-specific workspace containing only the current
accepted package, exact control manifests, hash-verified required inputs, model-selected
selector views, and empty output directories. It must not inherit sidecars, broad stage
directories, or undeclared data from an earlier run. Accepted outputs are promoted
explicitly to the canonical `program/` publication directory, and starting a later run
never deletes or overwrites earlier run evidence.

Every generated package has exactly one canonical executable entry point. The active
Implementation Profile currently names it `top-program.py`; handoffs, manifests, validation,
approval, and local execution all consume that single-sourced profile value.

## Preparation binds conventions; it does not defer them to code

Program Data Preparation classifies every Programming Plan item exactly once and binds it
to a concrete code handoff, an explicit deferral or blocker, or a repair route. Existing
immutable file reads carry artifact ID, hash, and exact path where available; future phase
outputs are separate generated dependencies and must never masquerade as readable
artifacts.

Semantic input obligations stay losslessly represented in plan coverage but are not treated
as paths. Only exact artifact IDs or concrete file paths enter file resolution; local code
must not convert a prose label into a missing-file blocker.

Preparation carries accepted materialization and decoder bindings into code generation. It
may not declare readiness while asking downstream code to discover, guess, or
reverse-engineer a load-bearing data convention.

Every load-bearing materialization binding gets one model-authored
pre-execution smoke-test contract. Program Execution runs these representative reads before expensive scientific
blocks, saves machine-readable evidence, and stops expensive work on failure with an
explicit route back to Data Intake Validation.

## One package first, expansion only on measured capacity

Program Execution owns complete Python authoring, internal numerical validation, any
necessary scientific expansion, local execution, and figure and output collection, inside
one scientific stage. The model chooses whole-package-first. Complete-module or
semantic-chunk assembly is allowed only as a measured capacity fallback and must preserve
the full scientific scope.

Accepted generated modules form an exact in-package dependency store: every dependent
semantic chunk receives the canonical source registration for its declared module
dependencies, and a module path is never misread as a historical artifact identifier.

Checkpoints survive the retry. Every Code Generation checkpoint (package manifest,
whole-package response, per-module and chunk checkpoints, build plans, assembly and
integration reviews, and the API's manifest-revision request) is written under the
run-scoped pending root, which the run removes on failure. The engine therefore also keeps
a persistent copy under `<session output>/program/.code-generation-checkpoints/<inputFingerprint[:24]>/`
(dot-prefixed so promotion never collects it as a program file; `checkpoint-cache.json`
records the full fingerprint): the copy is refreshed on every exit of package authoring,
success or failure, and restored into a pending root that carries no manifest checkpoint
of its own. A restored file is not trusted by its presence - it passes the same
schemaVersion, input/package/module fingerprint, and re-parse gates as a checkpoint
written in the same run - so an operator retry of byte-identical inputs after a closure
failure reuses the manifest and the API-revised package and authors only the integration
review again, while any change to the handoff, the accepted upstream closure, the
scientific repair feedback, or the active repair packet moves the fingerprint and reuses
nothing. `AP_CODEGEN_CHECKPOINT_REUSE=0` turns the cache off in both directions.

Reviews repair, they do not regenerate. `unresolvedIssues` in a whole-package, module,
build-plan, or chunk response is reserved for code the response leaves unimplemented or
incomplete; an absent upstream authority or another scientific limitation belongs in
`scientificContract` with an explicit blocked/not-run output path. Integration review
`status=passed` is mechanically invalid while any module-generation record carries a
non-empty `unresolvedIssues` array (package-level entries are merged into the entry-point
record), and both the author-side and the reviewer-side prompts say so. The
package-manifest call and both integration review rounds - including the post-hoc
manifest-preservation and entry-point checks that follow a review - get exactly one
mechanical repair round (`completeWithOneMechanicalJsonRepair`): the original prompt is
re-sent with the validator's defect lines verbatim, the engine's per-module
`[{path, unresolvedIssueCount}]` counts, neutral wording that names no verdict (the API
decides between `needs_revision` naming declared modules and `blocked_upstream` with the
exact route id), and the rejected response verbatim; the rejected response and its
defects are kept in `integration-review-00N.rejected.json` and
`package-manifest.rejected.json` sidecars (attempts appended, never overwritten). An
upstream route, a transport contract verdict, an abort, or a stop is never repaired
locally; a second rejection is the stage failure it always was; the whole-package call
keeps its complete-module fallback ladder. A repair that turns a mechanically invalid
`passed` into `needs_revision` is a convergence measure, not a saving: the module revision
and the second review it triggers cost on the order of one million tokens per module,
spent on acting on the reviewer's own preserved signal instead of regenerating the package
from scratch.

The manifest prompt names the exact ID namespace `modules[].requiredArtifactIds` must use
(the routing handoff's `program-data-preparation-*` / `program-planning-*` /
`code-generation-input-*` Artifact Store registrations, one namespace with
`dataBindingManifest.required_inputs` and `codeGenerationHandoff.must_read`), carries the
engine-enumerated available-ID set as a prompt line, and states the exact-set rules the
validator enforces (`modules[].path` equals `required_code_modules`, `manifest.outputs`
equals the accepted `output_contract`, review `moduleFindings` paths equal the manifest
module set), so none of these gates is discovered only by rejection.

## A figure must contain a figure

A generated figure PDF must carry substantive authorized scientific visual content. A
title-and-message page, empty axes, an all-missing panel, or a notice that no accepted data
exist is an execution-status record, not a figure: the program omits that PDF and records
the unavailable output in machine-readable execution evidence. Computation Review owns the
scientific and visual judgment; local code preserves files and objective render facts.

Figure-disposition records distinguish manuscript figures, supplemental figures, and
omitted outputs. The interface may collapse a long rationale behind a disclosure control,
but it preserves the full text and never relabels an omitted output as manuscript evidence.

Figure PDFs are Program Execution outputs, not an independent scientific stage.

## Reviews see text, and say so

Model image input is disabled project-wide. Images and figures remain local evidence with
auditable provenance; provider requests are text-only and contain no image URLs or encoded
payloads. The Model Registry has no image-input capability control, and adapters strip
image attachments at the final request boundary.

Computation Review and Manuscript Review preserve rendered previews and their path/hash
manifests as operator evidence, and their model-authored reviews must state that direct
pixel inspection was unavailable and keep visual readiness unresolved. **Filenames,
extracted text, plotting code, and hashes are never substitutes for seeing pixels.**
The first-page preview render is an operator deliverable, not a model input: an operator
may skip it with `AP_SKIP_FIGURE_PREVIEWS=1`, in which case the figure-evidence manifest
still records PDF integrity, page count, and first-page text for every selected figure and
carries `previewSkippedReason` on the manifest and on each entry, so a missing preview is
never mistaken for a rendering failure.

Direct pixel inspection is a human obligation bound to the exact figure and page-render
hashes. It does not block internal research or creation of a submission-candidate manuscript,
but an obligation marked `mandatory_for_submission` blocks `submission_ready` until a valid
human observation receipt closes it. An adverse visual finding becomes explicit evidence and
returns to the model-owned review responsible for its scientific or presentation consequence.

A passing Computation Review also runs a claim-escalation scan: where the validated
pipeline can support a higher-value conclusion at bounded cost, that conclusion is listed
for the one-shot supplemental round instead of being parked as future work. This applies in
manual and auto modes alike.

## Evidence Synthesis is the workflow's one hard fork

Evidence Synthesis is a single scientific stage whose internal evidence inventory, risk
closure record, and claim decisions may remain separate machine artifacts for auditability.
It adjudicates every central claim against the active, precommitted Claim-Evidence Contract
and classifies both each claim and the project-level outcome as `supported`,
`validated_negative`, or `inconclusive`. It may restrict a claim to the evidence-supported
scope; it may not invent a favorable post hoc criterion.

`Validated_negative` is not absence of positive evidence. It is positive, claim-scoped
evidence that a predeclared scientifically relevant alternative, effect region, discrepancy,
or capability is excluded or materially bounded under stated conditions. It requires all of
the following:

- the discriminating observable, decision rule, scientifically relevant region, and required
  resolution were fixed before the decision-driving output was inspected; after any prior
  result access, a revised criterion applies only to a separately identified claim and uses
  evidence generated or acquired after the revised protocol's immutable commit, or a
  pre-registered held-out partition whose pre-commit inaccessibility to the operator,
  amendment author, and every criterion-influencing model or stage is established by the
  required hash-bound blinding receipt;
- the data, calculation, or experiment had sufficient sensitivity, identifiability, coverage,
  power where probabilistically meaningful, and numerical resolution to test that region;
- the load-bearing implementation and data path were validated for this exact use;
- uncertainty, robustness to load-bearing assumptions, and the contract's named alternative
  explanations were assessed;
- the result supplies an exclusion, bound, equivalence region, or comparably discriminating
  constraint rather than merely failing to discover an effect; and
- the conclusion is restricted to the tested domain, precision, assumptions, and evidence
  maturity.

A null point estimate, non-significant result, failed acquisition, non-convergence,
non-identifiability, inadequate dynamic range, unresolved implementation defect, wide
uncertainty interval, or underpowered test is `inconclusive`, not `validated_negative`.
Missing any load-bearing requirement above also yields `inconclusive`.

A robustly validated negative proceeds along the manuscript route with language matching its
exact exclusion or bound. It is a first-class publishable scientific outcome but not by itself
a readiness verdict. Of the three classifications, **only inconclusive routes to the internal
report on the strength of the classification alone.** `Supported` or `validated_negative` is
necessary for a submission-candidate manuscript but not sufficient; implementation validity,
risk closure, and Stage Contract 5's readiness dimensions still apply.

This is the hard scientific fork described by Law 6. The minimum-publishable judgment is
never carried forward as a caveat. When its repair opportunity is spent and the judgment is
still unmet, progress targets the internal Final Report, never the submission-candidate
route. Manuscript Draft enforces the recorded branch mechanically without locally authoring
the scientific judgment.

---

# Stage Contract 5 — Manuscript

**What this segment owes the operator:** a document whose claims are supported by the
evidence behind them, whose limitations reflect every unresolved issue the run
accumulated, and an honest statement of what a human still has to do.

## A manuscript becomes a submission candidate before it becomes submission-ready

A journal-form manuscript may be created only as a `submission_candidate` when Evidence
Synthesis records a supported or validated-negative central outcome, the implementation
supporting that outcome is validated, the minimum publishable dependency graph is met, and at
least one scientifically viable claim remains. Otherwise the workflow closes with an internal
Final Report that does not masquerade as a journal manuscript.

`submission_candidate` means the scientific project is eligible for manuscript drafting and
manuscript-level review. It does not mean that the exact bundle is ready to submit. Human-only
inspections, metadata correction, positioning, and venue preparation may remain open, but
they remain visible and cannot be represented as complete.

Publication readiness is a vector, not a score. The terminal readiness record reports at
least:

- scientific-claim readiness against the Claim-Evidence Contract;
- implementation and numerical-validation readiness;
- evidence traceability and reproducibility readiness;
- novelty and positioning readiness within the declared search boundary;
- manuscript completeness and declared-class readiness;
- visual and figure readiness;
- author-identity, citation, and metadata readiness;
- venue and submission-package readiness; and
- completion of every obligation marked `mandatory_for_submission`.

Each required dimension is `ready | unresolved | blocked`; `not_applicable` requires a
reason. No dimension compensates for another, and no weighted score may promote the bundle.
The overall state is `submission_ready` only when every required dimension has an
owner-authored ready state, every mandatory human obligation has a current, hash-bound
**closing** receipt, and no submission-blocking risk is open or invalidly scope-mitigated.
`findings_recorded` is not closing: the responsible gate must adjudicate the finding, any
revision must be re-inspected at its new hash, and only the resulting `clear` receipt closes
the obligation. `unable_to_verify` remains blocking. The engine derives only this
conjunction and validates each mitigation against the exact current CEC and authority hashes.

Readiness belongs to an exact canonical bundle hash and authority snapshot. A change to the
manuscript, figures, evidence, code, data, claims, target, or metadata invalidates every
affected dimension and receipt. Unaffected dimensions survive only through exact dependency
and hash lineage, never because a filename stayed the same. The final decision to submit is
human and is never taken automatically.

## Caveat coverage is a contract with the force of citation coverage

Every unresolved gate caveat, every caveated-forward event, every recorded advisory, and
every mandatory human-verification obligation is carried with a stable identity into the
Final Report's merged warning list — in machine state **and** in the PDF — and the
manuscript's limitations reflect them without loss.

**A caveat that is honest in machine state but invisible in the human-read product is a
laundering defect.** Local-intervention markers such as `rendered_by_local_fallback` and
its kin surface in the human-read product inventory as well, because a reader deciding how
much to trust a document is entitled to know which parts of it the engine produced
mechanically.

## Review audits the declared class, and the venue step is terminal

Manuscript Review owns the model-authored manuscript-level readiness dimensions and, when a
scientific or manuscript dimension is not ready, exactly one primary repair route. It audits
the finished candidate against the `journalTargetClass` the Research Contract declared: a
document whose evidence supports a note may not be dressed as a flagship article, and the
mismatch is a finding, not a presentational preference. It does not close human-only visual,
identity, or submission-package obligations that it could not perform.

Journal-Fit Review is the terminal venue-classification step. It records the recommended
venue, alternatives, positioning, risks, and unresolved submission blockers, then proceeds
to Final Report without opening another upstream repair cycle. Repair Router is not an
independent workflow stage.

## Rendering must not change meaning

Human-readable scientific artifacts are model-authored LaTeX/TeX, compiled locally to PDF.
Local formatting and compilation must not alter scientific meaning.

One exemption, and it is narrow: transport-only serialization of an **already-accepted**
machine artifact for a report-class stage may be rendered locally, under the conditions and
markings Protocol ROBUST defines. The manuscript document never travels that path.

A newly compiled canonical PDF is promoted only after a readable candidate succeeds. A
failed rerun preserves the last accepted PDF rather than replacing it with a broken
candidate. Multi-file terminal bundles such as the Final Report are promoted as one
reversible transaction, and workflow state exposes a new canonical path only after the
promotion succeeds.

Compilation and visual preflight apply to the final candidate bytes **after** every
deterministic presentation transform, including shared headings, metadata insertion, bundle
assembly, and pagination-affecting formatting. A successful preview of pre-transform bytes
cannot authorize promotion of different final bytes.

A valid configured persistent researcher identity is rendered through the standard mechanism
bound by the active Implementation Profile. The current profile uses ORCID's `orcidlink`
author-name icon, not an email macro, bare URL, or invented footnote. Invalid or mismatched
metadata stays an explicit review finding and is never invented or silently repaired locally.

## The Final Report tells the operator what a human must still do

The pre-submission human obligations scattered across the workflow — figure pixel
inspection, full-text novelty verification, ORCID and metadata checks — are merged into one
explicit checklist in the Final Report, so the operator has a single authoritative list
rather than a set of obligations recoverable only by re-reading every stage.

Every human-only obligation has a stable ID, purpose, exact artifacts to inspect, finding
types that require scientific rerouting, and classification
`mandatory_for_submission | recommended`. A recommendation remains advisory; a mandatory
obligation cannot be satisfied by prose elsewhere in the session.

A human observation receipt records the obligation ID, accountable operator identity,
timestamp, exact artifact paths and SHA-256 identities, inspection method, completion result,
findings, and affected scope. Completion distinguishes `clear | findings_recorded |
unable_to_verify`; only `clear` closes the obligation automatically. A relevant artifact
revision invalidates the receipt and reopens the obligation. Blanket confirmation is invalid
unless the structured receipt independently covers every obligation and artifact identity.

Local code validates receipt structure, hashes, coverage, and staleness; it does not judge a
human finding's scientific meaning. A closer full-text precedent, misleading rendered figure,
or attribution conflict becomes explicit evidence and routes to the model-owned gate
responsible for its consequence. A human approval click or continuation choice is never
claim-supporting evidence.

Every operator-requested rerun of a gate appears in the audit trail and in the Final Report
snapshot, so a verdict reached through repeated explicit reruns is visible as such to the
final reader. Every `materially_revised_target` reset is audited with the dependency-graph
nodes that changed.

The workflow may reach Final Report with recorded unresolved limitations — through explicit
operator continuation, the documented caveated-forward policy, or a model-authored pass. It
must never silently promote an unresolved result to `submission_ready`.

## Completion is a terminal record, not a claim of success

Every run ends in exactly one auditable terminal class:

- `submission_candidate_closure`: the minimum publishable scientific project is met and a
  candidate manuscript bundle exists; its readiness vector may still contain unresolved
  human or submission dimensions;
- `internal_report_closure`: the project is inconclusive, invalid for the central claim,
  below its minimum publishable contract, or deliberately closed without a candidate
  manuscript; or
- `operational_degraded_closure`: a required authority could not be produced even as a
  model-authored degraded artifact and the guaranteed local terminal record was required.

`submission_ready` is a property of an exact submission-candidate bundle, not a fourth
scientific route and not a synonym for workflow completion. Every terminal records the active
Research Contract Bundle, evidence boundary, canonical hashes, central-claim classification,
open and mitigated risks, exhausted and operator-requested repairs, human obligations and
receipts, and the next action that remains authorized. A terminal is never inferred from
stage position, elapsed time, file presence, or absence of queued work.

A terminal record is an immutable run snapshot. After `submission_candidate_closure`, later
human receipts and readiness decisions are appended as versioned Submission Readiness
Records bound to the exact candidate-bundle hash; they never rewrite the terminal. A closing
receipt may promote the exact unchanged bundle from an unresolved readiness vector to
`submission_ready`. `findings_recorded` first requires adjudication by the owning gate, and a
scientifically material adverse finding starts a new run lineage from the immutable terminal
snapshot and returns to that gate. Any revised artifact receives a new bundle hash and new or
explicitly lineage-preserved readiness dimensions; `unable_to_verify` cannot promote it. A
non-scientific post-terminal revision becomes a legitimate successor only through an
immutable Candidate Bundle Revision Record binding the parent terminal, old and new bundle
hashes, exact change manifest, change class, affected readiness dimensions, responsible
owner, and the owner's explicit judgment that scientific meaning is unchanged. A Submission
Readiness Record may reference only the original terminal hash or such an accepted successor.
Any change to a claim, evidence meaning, scientific figure content, Target Definition,
Target Novelty Authority, or Claim-Evidence Contract starts a new run lineage and cannot use
this lightweight successor path.

---

# Versioned Implementation Profile

This profile binds exact operating values and implementation single-sources for sessions that
record Charter 2.0. It may specify provider limits, retries, file and symbol locations,
environment switches, UI aliases, and compatibility adapters. It cannot create scientific
authority, waive a Stage Contract, change a gate class, convert an advisory into a blocker,
or make inferred permission safe. A profile change that changes scientific meaning,
acceptance, routing, or terminal eligibility requires a Charter change as well.

The profile SHOULD be machine-readable. Human prose may explain a value but must not become a
second independently maintained literal.

## Profile SSOT — Single sources of truth

Duplication of a rule across prompt text, validator, and type is how prompt/validator drift
becomes possible. Where a contract has a single source, it is named here and must not be
shadowed:

- `server/src/services/modelTokenBudget.ts` is the executable source of truth for token
  limits and budget arithmetic. Prompts, Model Registry entries, model-name heuristics, and
  provider adapters must not maintain competing limits.
- `MANUSCRIPT_REVIEW_STATUS_VALUES` in `orchestrator.ts` is the reference pattern for
  single-sourcing. Enum values **and required-field lists** are defined once and drive the
  prompt schema text, the validator, and the TypeScript type together, so drift is
  structurally impossible. Required-field drift between prompt and validator is a live-run
  defect class in its own right, and it is the half most often forgotten. Every new or
  revised stage contract follows it. **Migrating the remaining hand-written enum literals is
  standing engineering debt tracked against this note.** Schema drift found in a live run
  is a blocking engine defect, not a caveat.
- `journalTargetClass` is single-sourced in `types.ts`.

## Profile CALL — Current call-capability values

- Project context ceiling: 1,000,000 tokens.
- Project maximum-output ceiling: 384,000 tokens.
- Estimation and transport headroom: the smaller of 32,000 tokens or 10% of the effective
  context window.
- Minimum remaining input budget: 8,000 tokens.
- Effective context and output capabilities: the minimum of the project ceiling and the
  corresponding Model Registry capability when one is declared.
- Usage accounting: provider-returned token usage when available; otherwise the tokenizer
  or conservative estimator bound by `server/src/services/modelTokenBudget.ts`.
- Conditional internal continuation limit per merged stage: 1.
- Retry counts, backoff, jitter, and spend ceiling: the versioned values exposed by the same
  executable configuration authority and recorded in the session profile snapshot.

## Profile EXEC — Current execution, rendering, and control bindings

- The canonical executable entry point is `top-program.py`.
- Auto Research defaults to Off. External Numerical Data Acquisition defaults to On and is
  independently user-switchable; scholarly full-text acquisition remains governed by its
  separate contracted evidence path.
- Report-class local-first serialization: a stage that registers its own deterministic
  renderer (`renderLocalReportLatex`) renders its LaTeX phase locally by default; the
  report-class stages listed in the frozen table
  `LOCAL_FIRST_REPORT_LATEX_STAGE_RENDERER_LABELS` (exact binding labels) render locally
  by default through the generic renderer behind a mechanical TeX pre-check (route reason
  `stage_default_generic`); the generic renderer covers every report-class stage under
  `AP_LOCAL_REPORT_LATEX=1`; `AP_LOCAL_REPORT_LATEX=0` disables all of them. Derivation
  Execution (and its continuation) and the Theory Derivation Addendum are excluded by
  default; `AP_LOCAL_REPORT_LATEX_EXCLUDE` adds operator exclusions. The manuscript remains
  authorial LaTeX and is excluded from this transport path.
- Manuscript Draft citation precheck: after the exporter compiled the accepted draft (cite keys
  already canonicalized against the staged references.bib), the engine computes the same
  single-source citation facts from the on-disk TeX, the staged references.bib, and the
  citation plan. A bucket shortfall (declared minimum minus cited assigned keys, with the
  uncited assigned keys the staged database resolves) or a cited key the staged database
  cannot resolve is written as mechanical lines to `manuscriptDraftCitationShortfall` and
  `manuscriptDraftLastIssues`, joins the next draft call's revision actions, and sets
  `manuscriptDraftRepairPending` so the next `continue` runs ONE engine-requested revision;
  an engine-side plan / staged-bibliography contradiction spends no revision and is exposed
  in the completion message instead. The monotonic, target-scoped counter
  `manuscriptDraftCitationPrecheckRounds` (max-merged on save) allows the precheck only while
  it is 0 and is reset solely by the upstream reruns (Research Contract invalidation,
  Data-Need Check reset, idea-board change), never by draft acceptance, so the precheck cannot
  loop; no draft-time snapshot is an acceptance authority (the gate re-measures the current
  files). Local code counts keys only; the relevance of every citation stays API-authored.
- Derivation Plan pass route: with one configured model and no active Derivation Plan repair
  (`derivationPlanRepairPending` or a canonical repair packet targeting the plan) the plan is
  authored in a single Plan Finalization call (`buildSingleModelPlanPrompt`: the finalization
  contract plus the draft call's selected-idea, citation-plan, and user-feedback inputs; the
  plan id is minted before the call and bound as the expected revised artifact). Peer models
  or a repair baseline keep the chair-draft / peer-revision / finalization sequence, and
  `AP_PLAN_TWO_PASS=1` forces it; every two-pass run writes the chair draft verbatim to
  `plan/plan-draft.json` (a registered field subset, no workflow state field) so the draft
  and the finalized `execution-plan.json` can be compared. Both finalization routes run the
  same mechanical structural gate in the transport (`collectDerivationPlanArtifactIssues`:
  non-empty `title`/`summary`, four non-empty string-array sections; one completeness repair,
  then a contract rejection). The `Derivation step <id>:` label the prompt requests is read
  through the shared `DERIVATION_PLAN_STEP_LABEL_PATTERN`; a missing or duplicate label is a
  logged observation by default (the coverage index keeps its positional
  `derivation-step-NNN` fallback) and becomes a transport defect only under
  `AP_PLAN_STEP_LABEL_GATE=1`.
- Artifact Store planning is direct-first: a stage's `forceArtifactAccess` request activates
  the planner only when the prepared inline prompt reaches
  `ARTIFACT_ACCESS_FORCE_MIN_BUDGET_FRACTION` of the input budget (default 1.0, overflow
  only). `AP_ARTIFACT_ACCESS_FORCE_FRACTION` set to a value in `[0, 1)` is the explicit
  operator override; `0` restores always-plan-when-forced. The call-input manifest and the
  artifact-access `status.json` record the mechanical `activationReason`. While the inline
  prompt still fits, three consecutive ready rounds that leave the same mechanical gap set
  open (same notice schema, same sorted gap identifiers) end planning with
  `protocol_fallback` to the lossless inline prompt; a `request_artifacts` round resets that
  streak, the streak is checkpointed with the conversation so a resumed process does not
  restart it, and over-budget calls keep the full round allowance.
- Engine-injected echo fields on the API transport: the back-half stage transport runs a
  stage's `materializeArtifactJson` hook before validation, and the accepted artifact is the
  materialized one. The hook copies only values the engine already holds into the fields
  that must echo them - the Novelty Context Check's recorded candidate count, provider
  failure/truncation counts, retrieval-manifest status, canonical candidate signatures, and
  required retrieval-gap markers (unioned with the API's own gaps, never substituted); the
  target definition's accepted risk-advisory list (left as authored, and routed to repair,
  when the API omitted any high-level advisory, identifiers compared in their canonical
  form); the claim-evidence contract's reuse
  receipt, companion section bindings, post-Target authority projection, and latest
  advisories (left untouched when no such authority exists); the post-Novelty Idea
  Report's per-candidate advisory projection; the Data-Need Check's `selectedIdeaId` and the
  union completion of `availableEvidenceIds` / `downstreamGeneratedEvidenceIds` with the
  evidence ids the Research Contract classifies there (an id the API listed is kept in
  place, one that does not belong stays a validator defect; `inputs`, `overallStatus`,
  `blockers`, `recommendedNextStage`, and `repairRoutes` are never touched); the Data
  Contract's `selectedIdeaId`, `sourceDataNeedCheckId`, `downstreamGeneratedEvidenceIds`
  and, for every requirement whose `dataNeedId` is a current D-ID, the nine inherited
  Data-Need Check fields (`purpose`, `role`, `inputKind`, `provenanceClass`, `status`,
  `requiredForClaimIds`, `requiredEvidenceIds`, `materializationRoute`, `missingAction`)
  plus the union completion of `requiredFields` / `acceptedSources` / `validationChecks`
  with the D-ID's `expectedFields` / `sourceCandidates` / `validationCheck` entries,
  while a requirement with an unknown `dataNeedId` and the contract-level `status`,
  `nextStage`, `issues`, `csvPolicy`, and `simpleNumericCsvRows` stay API-authored (the
  disagreement channel is `status=blocked` with `nextStage=Data-Need Check`); the Data Auto
  Acquisition's per-D-ID `inputKind` (results and candidates) and `upstreamStatus`, with a
  missing or illegal `disposition` preset only where the upstream status fixes it
  (`available` → `already_available`, `deferred` → `deferred`) while a legal but wrong
  disposition, `candidateSourceIds`, `unresolvedDataNeeds`, `status`, and
  `nextStageRecommendation` are left as authored; the Program Planning Handoff's registered
  identities (`selectedTarget.currentRunDisposition` from the control plane; for every
  current-call artifactId in `inputFileRoles` the marker's sha256 and required flag, and its
  sourcePath - overwritten when the marker carries one, deleted when it carries none;
  `executionMaterializations[].sourceArtifacts[].sha256` for every current-call artifactId;
  and `derivationHandoff.immutableExecutionBindings` as the accepted Execution identity with
  its four locator/count pairs), read from the same validation context the validator judges,
  while an unregistered artifactId, a missing coverage entry, and every role, locator,
  partition, and binding decision stay API-authored and `coverageManifest` is never
  prefilled; Program Data Preparation's `program_plan_id`/`source_data_artifact_id`, the
  `category`/`sourcePointer` of every `planCoverageManifest` itemId the index defines, the
  canonical artifactId (an `AP_ARTIFACT_REFERENCE` alias resolved), sha256, and portable
  path of every immutable read entry the current catalog knows, and the empty
  `upstream_repair_route` a ready handoff must carry when the field is absent; and the Final
  Report's `status` (from the canonical warning state), the three operational stage lists,
  and - with a Journal-Fit Review - the ordered `submissionBlockers`, while the four review
  enumerations (`achievedLevel`, `contractAlignmentStatus`, `implementationValidityStatus`,
  `scientificContributionReadiness`) are filled only when the API left them empty (without a
  Journal-Fit Review only `achievedLevel=internal_only`), so a written disagreement between
  the report and the review remains a validator defect instead of a silent overwrite; the
  Final Report save path reads the same values through the same resolver. Judgment fields
  are never touched, no defect
  is emitted by materialization, and the validator still judges the accepted artifact. Every
  value the hook changed is recorded as `materialization-diff.json` beside the dual-artifact
  binding (long string leaves as length plus digest, never as a second copy of the text),
  never on the artifact itself. The manual (operator-pasted) stage paths do not run
  these hooks: a pasted artifact must carry the echo values itself and is validated as
  written.
- Programming Plan stale-id gate: a top-level `requiredLocalInputs` entry that is id-shaped
  (one token without whitespace, path separators, or an extension) must be an artifact id the
  Program Planning Handoff call registered (its `inputFileRoles` artifactIds, the ids its
  `coverageManifest` classified, or a transport alias of that call); any other id-shaped
  entry is a mechanical defect repaired in transport, never a silent missing-file marker at
  Program Data Preparation. Path-shaped entries keep the missing-file route, prose entries
  stay semantic obligations, and a Handoff without `inputFileRoles` disables the gate. At
  Program Data Preparation an id-shaped declaration no catalog entry carries is registered
  as an `unregistered artifact id` marker without a source path; it is never resolved
  locally by hash or name.
- Idea Report and Idea Confirmation prompt inputs are supplied once per identity: each board
  idea's complete record appears exactly once in the Idea Report prompt (its presentation
  twins, proposer display identity, and empty values are stripped mechanically by
  `stripPresentationTwins`; every judgment field passes through unchanged), the
  provisional/highest-ranked pointer is an identity reference `{ideaId, title, rank}` to the
  committed or default selection rather than a second copy, and the post-Novelty complete
  board is an ordered identity table plus only the records not already among the ranked
  records. Idea Confirmation scoring reads the accepted Novelty Context Check JSON as the
  complete mechanical projection (every top-level field passes through as written, every
  board assessment retained, no id filter; the presentation render remains the legacy
  fallback and the prompt labels which form it carries) and the accepted survey's
  `defensibleOpenQuestions` verbatim, so the prompt's named-gap check verifies against the
  accepted list instead of an absent one. No local ranking, summary, or content rewrite is
  applied to any of these inputs.
- Novelty retrieval products are persisted once per fact. The per-idea candidate file
  (`autophysicist-idea-novelty-candidates-v4`) keeps every retained provider record, so
  authority revalidation still recomputes the canonical count from the complete set; a
  record's `note` is omitted only when it is byte-identical to its abstract or to
  `journal year abstract`, the omission kind is recorded as `noteOmitted`, and every reader
  restores it mechanically before identity extraction (legacy files without the marker read
  unchanged). Provider-level coverage and diagnostics move to a per-idea retrieval-audit
  sidecar; the citation-chain, requery, and omitted-record blocks stay in the candidate file.
  The search stage also writes `novelty-unique-records.json` (one group per canonical paper
  identity under the same transitive alias union as the anchor registry, every provider
  record kept verbatim inside its group, group count equal to `metadataCandidateCount`) and
  one hit list per idea (canonical identifiers into that table plus the idea's own search
  blocks), and the Novelty Context Check registers the table and the hit lists instead of the
  per-idea complete files whenever they all exist and the table's recorded group count equals
  `metadataCandidateCount` (otherwise it falls back to the per-idea complete files, so the
  count equality it states is one the engine actually holds). The prompt states the count as unique
  canonical paper groups and carries the short phase-bound output rule in its machine phase
  while the LaTeX phase keeps the complete LaTeX rule. No record is ranked, merged, or
  summarized locally.
- Research Contract inputs are supplied once and declared honestly. The target-definition
  call attaches the complete original source package as an exact full attachment (through the
  same builder every source-authority stage uses) because its source-delta rule asks the
  API to verify absence claims against that text; the prompt states that the package is
  attached, and that no absence claim can be verified when the session carries no source
  document. The claim-evidence call attaches neither the source package nor the broad
  Literature Survey: it declares that the source-delta verification lives in the attached
  target definition and that the Novelty Context Check is the idea-specific literature
  authority it carries. When the committed v2 selection has companions and no forced
  target-specific recheck, the Idea Report is attached as the engine's id-level projection
  (`autophysicist-idea-report-selection-projection-v1`: every top-level field as written,
  the exact v2 contract included, `rankedIdeas`/`excludedIdeas` limited to the selected,
  constituent, and companion ids, the omitted ids listed); a forced recheck keeps the
  complete report. When a stage's dual-artifact transport rejects the API-authored
  artifactJson after its one completeness repair, the engine first persists that artifact
  verbatim with the recorded mechanical defects and the call's `artifactJsonValidationId`
  as `rejected-artifact-json.json` under the session's
  `call-inputs/rejected-artifacts/<stage>/` directory (keyed by the base stage label, so a
  transport sub-round such as an envelope repair shares the stage's sidecar); an accepted
  artifact for the same stage removes the sidecar. An operator stage retry
  (`retryWorkflowStage`, which every chat rerun synonym reaches; the Data Contract and Data
  Auto Acquisition rerun branches of the operator dispatcher; and the Data Intake Validation
  checkpoint's `continue` that starts the stage without an accepted artifact, the action its
  Needs Retry message recommends; and the Manuscript Review retry - the `continue` its
  Needs Retry message recommends from the accepted draft, and the `rerun` at the review
  checkpoint) arms a `repair_from_previous` marker (`stageRetryRepairContexts`)
  for every stage in `WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS` (the two Research Contract
  stages, the four data stages: Data-Need Check, Data Contract, Data Auto Acquisition,
  Data Intake Validation, and Manuscript Review) whose sidecar exists; a new selection authority clears the
  markers. A stage whose generator does not bind an `artifactJsonValidationId` keeps its
  sidecar inert: the marker is armed but never resolved. The owning generator re-supplies
  the rejected artifact and its defect list
  for repair only when the sidecar was validated under the identical
  `artifactJsonValidationId` and was recorded no later than the retry request, records
  `retryMode` and the sidecar locator in the call-input manifest, and otherwise authors
  fresh. The engine never edits, ranks, or judges the rejected artifact or the projected
  records.
- Eight back-half artifact calls validate the API-authored artifactJson inside the split
  transport, so a complete mechanical defect list reaches the model for its one
  completeness repair instead of the stage failing after transport: Manuscript Review
  (identity `manuscript-review-static-<sha16 of the SHA-256s of the manuscript TeX, the
  staged references.bib, and the citation plan>`; the evidence bundle computes the citation
  facts ONCE, alias-aware, from those three inputs - `buildManuscriptCitationFacts` in
  `manuscriptReviewEvidence.ts` derives e-print aliases and the canonical key equivalence of
  the staged references.bib - and the compile/render audit keeps every legacy exact-key
  field while appending `minimumMetWithStagedAliases` per bucket,
  `allApiMinimumsMetWithStagedAliases`, `stagedBibKeyCount`,
  `planSatisfiableWithStagedBibliography`, and `inputShas{tex,bib,plan}`; the same object
  travels in the payload as `frozenCitationFacts` and the apply gate uses it only while the
  on-disk inputs still carry that identity, otherwise recomputing through the same helper
  (a manual or legacy payload always recomputes); an engine-side plan / staged-bibliography
  contradiction fails the stage as a `WorkflowArtifactContractError` BEFORE the call; the
  in-transport collector emits every conjunct defect at once - route validity
  (`validateManuscriptReviewPrimaryRepairRoute`, null iff allowedToProceed, canonical target,
  non-empty reason and action), manuscriptReadiness <-> journalLevelStatus agreement through
  the gate's own reader, nextStageRecommendation equal to Journal-Fit Review when proceeding
  and to the route target otherwise, `not_applicable` forbidden while a plan exists, and
  `covered` only with `allApiMinimumsMetWithStagedAliases`, each bucket's shortfall listed -
  and the prompt states those rules; every emitted defect is a strict subset of an apply-time
  rejection over the same facts, and the gate stays final), Derivation Execution
  (identity `derivation-execution-v1-<hash of plan id, coverage ids, ledger ids>`; the
  in-transport collector and the post-call gate share one pure helper, and the prompt
  prints the engine-derived `{planStepId, derivationFlowIndex}` pairs and the ledger
  entry-id list whose ids the closure must classify exactly once), the Theory Derivation
  Addendum (`theory-derivation-addendum-v1`; the prompt's forbidden-term table is generated
  from the validator's own pattern constant, and the adopted-from-source locator rule is
  stated), Computation Review (identity bound to the active repair packet's issues), and
  both Evidence Synthesis calls (`evidence-synthesis-inventory-v1`,
  `evidence-synthesis-claim-decisions-v1`; the prompts state the accepted kind aliases,
  the readiness conjunction, and that a not-met minimum project or an inconclusive central
  claim is a legitimate, honestly reported outcome), and Data Intake Validation (identity
  `data-intake-validation-v1-<hash of Data-Need ids/roles + revalidation position>`; one
  shared collector, `collectDataIntakeCandidateArtifactIssues`, serves the transport
  closure, the post-call gate, and the manual channel: the engine-known identity defaults
  are echoed first, the normalizer's first rejection becomes one issue, then the routing
  and revalidation structure checks run; the `materializeArtifactJson` hook binds
  `loadBearingUsabilityStatus` to the value the routing formula derives from the
  API-authored validationRecords, and the prompt states that formula, the
  initial-validation constraint (`authorityChangeImpact=not_applicable`, resume at
  Derivation Plan) and the revalidation constraint (no reacquisitionRequests, a classified
  `authorityChangeImpact`, a declared `recommendedResumeStage`); the stage's retry message
  names the kept rejected artifact when its sidecar exists). Every post-call gate remains the
  final authority. A typed contract rejection (`WorkflowArtifactContractError`)
  propagates unchanged: the chair-failover wrapper rethrows it before any provider
  failover (never "all models unavailable", never pausing Auto Research on its account),
  and Derivation Execution never reads it as a truncated transport for its bounded
  continuation. The accepted-artifact record additionally carries
  `originalEvidenceSha256` and `artifactJsonValidationId`; when the same stage re-enters
  with byte-identical messages and the identical contract identity while its previous
  accepted record has no binding beside it (the LaTeX phase or the run's time budget
  failed after acceptance), the transport re-validates that artifact with the current
  validator and runs only Phase 2, recording the resumption in the accepted record and the
  binding (`acceptedArtifactJsonReuse`, which also names the model that authored the
  resumed Phase 1 artifact). Resumption is scoped to the session's own call-input root,
  and a resumed acceptance clears the stage's rejected-artifact sidecar exactly as an
  authored one does. A bound record, a changed prompt or attachment, a changed contract
  identity, or a record without the evidence hash is never resumed.
- The Research Contract calls carry the Source Formula Ledger in full; an operator may
  additionally opt in (`AP_RESEARCH_CONTRACT_LEDGER_INDEX=1`) to a second, complementary
  form. Because the complete ledger must stay attached until a reference transport exists,
  the index is pure duplication by default and is therefore off unless requested.
  When enabled, an engine index projection (`autophysicist-source-formula-ledger-index-projection-v1`)
  precedes the complete ledger attachment and the prompt states both forms: the entry lists (equations, inline math,
  parameters, statements, reported tables) are reduced to their ids, locators, roles, and
  executable statuses (symbols reduced to symbol names; never the exact TeX), while
  coverage, calibration provenance, baseline reproducibility, consistency findings, and
  downstream-use rules are copied verbatim and every other top-level field passes through
  as written. The complete ledger JSON stays attached in full as the exact authority until
  a reference transport exists; the prompt states which form serves which purpose, and an
  unreadable ledger JSON simply omits the projection. No ledger entry is selected, ranked,
  or rewritten locally. A stage whose cross-rerun budget is spent and that has no
  caveated-forward route is armed with the degraded-artifact directive for its artifact
  calls; the call-input manifest of every call whose messages actually carry the directive
  text records `degradedArtifactDirective` (the owning generation kind and its failed
  rounds; transport-only sub-calls built from fresh messages, such as the LaTeX phase, are
  not stamped), and the committed run that ran while armed is recorded on the workflow
  state as `degradedArtifactRuns` before the stage-rerun fuse resets the count it rests on.
  The accepted artifactJson is never marked
  by the engine: its degraded state is the API's own, authored through the stage schema's
  statuses.
- Bounded and truthful loop accounting (the cross-rerun fuse `stageRerunFailures`, one
  counter per generation kind, is the single bound; no second per-stage counter exists):
  - Every apply-time contract failure counts into the same fuse as a background failure,
    with the same exclusions (a transient provider error and an operator stop are not
    attempts): the manual review commits (Manuscript Review, Journal-Fit Review, Final
    Report), the Evidence Synthesis inventory and claim-decision commits, the Computation
    Review and Manuscript Draft missing-artifact checkpoints, Program Data Preparation
    (counted under the pseudo-kind `program_data_preparation`, which owns no generation
    run), and a payload-generation contract error inside the auto-drive's synthetic
    continue (attributed to the kind named by the error's typed stage label).
  - `STAGE_RERUN_OPERATOR_DECISION_KINDS` (`manuscript_draft`, `manuscript_review`,
    `journal_fit_review`, `final_report`, `evidence_ledger`, `claim_reconciliation`,
    `program_data_preparation`): a spent budget is an operator decision. These kinds
    neither arm the degraded-artifact directive nor take a caveated-forward degrade route
    (their route-table entries are overridden at the lookup). The checkpoint - manual
    `continue` and the auto-drive's synthetic continue alike - re-issues the cumulative
    defect list of the failure streak (the failed run's issue list plus the `Issue:` lines
    of the kind's unresolved failure checkpoints, engine text only) and accepts exactly two
    decisions: the checkpoint's explicit `rerun` (which arms the repair-from-previous
    markers) or a model change; a bare `continue` with the same model is refused. The
    guarded kind comes from one mapping (`resolveStageRerunCheckpointKind`: the Program
    Data Preparation pseudo-kind at its own stage, else the parked failed run of an
    operator-decision kind, else `manuscript_draft` at `claim_reconciliation`, whose
    missing-artifact checkpoint keeps no run), and while that kind's budget is spent
    (`resolveSpentStageRerunOperatorDecisionKind`) the checkpoint's `rerun` regenerates the
    FAILED kind's artifact wherever the failure is parked - an apply-time failure parks at
    the previous accepted stage, so the inventory is regenerated at `computation_review`,
    the claim decisions at `evidence_ledger`, the draft at `claim_reconciliation`, the
    review at `manuscript_draft` - never the accepted upstream artifact of that stage;
    within budget every stage keeps its documented retry meaning. A model change is judged
    against the model recorded with the counted failure (the failed run's chair, or the
    failure message's model id; a manual apply that carries no `modelId` records the
    manual-API placeholder, so the first chair-labelled continue after it counts as a
    change). Auto Research halts there reliably (flag plus recorded disable intent), which
    is what closes the observed unattended 60 s review retry loop: the flag flip alone was
    undone by the auto-drive restore and by the persistence resolver under polling.
  - `WorkflowArtifactContractError.stageLabel` is set at the throw site (never parsed back
    out of the message) and the fuse records it per kind as `stageRerunFailureStageLabels`
    (union-merged within a validation target, following the reset epoch). The
    degraded-artifact directive is armed only for a call whose label was recorded; an empty
    list keeps the kind-level behaviour (live trigger: three Program Planning Handoff
    failures had wrapped the unrelated Programming Plan call of the same kind).
  - `resetStageRerunFuseForCommittedKind` is the single reset site (degraded run record
    first, then the count and its labels, then the reset epoch, then the kind's failure
    checkpoints are pruned as resolved) and runs on every commit path: the background
    finalize in the same save as the completion, the manual-stage commit and every
    applyManual* success, a settle step when the next run of a kind starts while its
    completed predecessor's count is still armed, and the post-run continuation as a
    fallback. The persistence layer carries the fuse fields and the degraded records from
    the original caller into the epoch/append merge even when stale-session protection
    replaced every ordinary field (the observed shape: a committed run whose count stayed
    at 3 with no epoch and no record).
  - `degradedArtifactRuns` provenance is visible where the artifact is consumed: the label
    of an attachment whose path belongs to a recorded kind carries the record's own fields
    (`generationKind`, `runId`, `failedRounds`, `committedAt`) verbatim; the Final Report
    status snapshot lists the records under the fixed key `degradedArtifactRuns`, and a
    recorded run counts as a canonical warning.
  - `carriedCaveatRecords` are structured twins of the `carriedCaveats` strings (the string
    stays the persisted authority, byte-identical), each tagged with `originSite` - the
    engine code path that recorded it (`stage_rerun_fuse`, `validation_gate`,
    `review_advisory`, `operator_diagnostic_continuation`) - and the engine-known `gateId`
    and `validationId` of that path. Prompts attach the records (one per carried string,
    legacy strings as text only) instead of a second copy of the string list, with a legend
    that states what `originSite` is and nothing about weight: provenance never discounts a
    caveat. The five `*BestEffortRounds` counters are deprecated (documentation only): no
    prompt reads them and no loop is bounded by them.
- Back-half prompt attachments follow a per-stage attachment policy
  (`server/src/services/workflow/attachmentPolicy.ts`): a frozen table keyed by (stage
  label, artifact kind) that decides only the transport form of an attachment — `full`
  (the complete body; the default for every pair the table does not list), `projection`
  (a field subset of the API-authored record; every omitted top-level key is registered
  with a reason and the audit test walks each projection against that registry), `index`
  (an engine id/locator index), `locator` (a one-line pointer to the byte-identical
  Artifact Store entry, resolved by SHA-256 equality in the session catalog; when no entry
  carries that hash the engine first registers the complete body in the store under its
  deterministic pack id and logs that registration, so the locator always resolves and a
  record rewritten on disk after an earlier registration is never silently re-inlined in
  full), or `omit`. Independently of the table, the two shared attachment builders (the
  critical-artifact bundle and the prepared-data pack) apply a direct-first *head window*
  rule: while a bundle's distinct bodies fit its inline budget (half of the chair model's
  input budget, `WORKFLOW_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_FRACTION`, operator override
  `AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS`) nothing is windowed; above it the largest
  eligible plain-text bodies longer than the cap (`WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS`,
  override `AP_ATTACHMENT_HEAD_WINDOW_CHARS`, 0 disables) are registered in the store in
  full and inlined as a head window, one at a time, until the bundle fits: a one-line
  header (`artifactStoreId`, source path, SHA-256, total, head, tail, and omitted char
  counts) followed by the leading two thirds of the cap, an
  `[[AP_HEAD_WINDOW_OMITTED chars=N]]` marker line, and the trailing third, positional and
  never selected or rewritten. Never windowed: a pinned identity (`preserveId`, whose pack
  id carries no content hash), a JSON document, structured, tabular, bibliographic,
  source-code, or API-authored document files (`.json .jsonl .csv .tsv .bib .bbl .py .ipynb
  .yaml .yml .toml .xml .sh .ps1 .tex .ltx .latex .md`), and in the prepared-data pack anything that
  is not a decoded acquisition text representation listed by the fetch manifest (prepared
  files are executable binding targets). The inline budget follows, in order, the chair the
  calling stage resolved, the chair of the active generation run, the smallest-budget
  registered model, then the project default. A window entry is a transport alias of its
  complete body: Program Planning Handoff cites the window entry by its own current-call id
  (its validator knows only registered markers) and counts it among its transport aliases,
  Program Data Preparation maps the window id to the `artifactStoreId` in
  `artifactAliasToCanonicalId` (a window id in a read entry is echoed as the complete-body
  id; `coverageManifest` classifies the complete-body id, which the machine-readable
  coverage index lists), and the planner treats an exact read of the complete-body id (or
  an explicit blocker) as discharging a required window entry's read obligation and its
  classification in coverage as covering the window entry, while re-reading the partial
  window entry itself never discharges it; the complete-body id is listed in the catalog
  envelope. The complete body is reused only from a canonical,
  content-addressed store entry (id suffixed with the body hash), never from a pinned bare
  id. Any attachment that travels as a head window activates Artifact Store planning for
  the call (`bounded_attachment`, or `bounded_required_attachment` when a required one is
  present); a required one whose planning does not complete fails closed
  (`ModelTokenCapabilityError`) instead of running on a partial prompt (an optional window
  whose planning does not complete is sent as the bounded window and the manifest says so),
  a transport-only call (`skipArtifactAccess`) that carries a required window fails closed
  the same way, and a terminated planning conversation of any call carrying head windows,
  whatever its activation reason, is set aside (`conversation-checkpoint.terminated-*`) so
  the next attempt starts a fresh planner conversation; the narrowing-round counter travels
  with the conversation checkpoint. A planner whose API-selected final context exceeds the input budget under
  byte-exact transport contracts is asked to narrow its non-hard reads for at most
  `MAX_FINAL_CONTEXT_BUDGET_NOTICE_ROUNDS` rounds
  (`autophysicist-final-context-budget-repair-v1`; skipped when the irreducible part, the
  stripped contract plus envelope, state pack and hard reads, already exceeds the budget;
  the planner is told the budget), and an over-budget ready context is never reused. The
  Program Data Preparation selector probe reads the JSON bodies inlined in the call and,
  through the Artifact Store, the JSON authorities its locators and head windows name. A
  provider that rejects an inline prompt
  as too long (its own context-length error, never an output-length stop or a rate limit)
  is retried exactly once through Artifact Store planning
  (`provider_context_length_error`) when the call had not planned and carries no lossless
  inline contract; this retry applies to every session, pinned or not. When the rejected
  request was itself a planned final request, the call's ready context and planner
  conversation are set aside (`ready-context.rejected-*`,
  `conversation-checkpoint.terminated-*`), the provider's verdict is kept as
  `provider-rejection.json` and handed to the next planner of that call, and the error is
  rethrown, so the same request is never re-sent by the same estimate. A stored head-window
  entry loaded by id for a downstream pack (Code Generation authorities, the prepared-data
  preview) resolves to the complete body its first line names. Projections,
  indexes, and locators are registered without a source path and carry `sourceArtifactPath`
  and `sourceArtifactSha256` in their body; an index body states that the complete record
  is not inlined in the call (the policy header owns that transport statement, so a
  projector sentence written for the case where the complete record follows as its own
  attachment never reaches an index body); and the transformed entry keeps the record path
  it stands in for as `recordPath`, which the persisted authority maps and prepared-data
  exclusion lists of Program Planning Handoff and Program Data Preparation read
  (`resolveAttachmentRecordPath`), so the disk copies of those maps do not depend on the
  transport form and the transformed entry never poses as the record itself. The policy is
  pinned per session as `attachmentPolicyVersion` at creation; a session without the field
  attaches every artifact in full, so in-flight prompts and Derivation checkpoint
  fingerprints do not move. A session created under `v1` whose Derivation Plan or
  Execution is the first call to register the complete Source Manifest attaches it in full
  once (no catalog entry carries its hash yet) and resolves the locator from the next
  resume on, so its Derivation checkpoint fingerprint moves once; legacy sessions are
  unaffected. Wave 1 (`v1`): the Research Contract target and claim-evidence records travel
  receipt-stripped (reuse receipt, companion-section bindings, `*Preview` fields, identity
  hash, signature, timestamp omitted; everything else verbatim) to Computation Review and
  the Evidence Inventory; the Novelty Context Check travels as the Data Contract novelty
  projection (verdict, obligations, advisories, gaps, reliability, coverage verbatim;
  assessments limited to the selected idea) to Calculation-Need Check, Derivation Plan, the
  Evidence Inventory, Manuscript Draft and Review, and to Claim Decisions unless the
  accepted Calculation-Need Check requires a final-scope novelty reconciliation, in which
  case the complete record is attached for the prior-work comparison; the Source Manifest
  travels projected (per-file path, byte length, and SHA-256 kept; per-file dependency
  records and per-part hashes omitted) to Data-Need Check, and as a locator to Data
  Contract, Data Auto Acquisition, Derivation Plan, Derivation Execution, Derivation
  Review, and Program Planning when no current Data-Need input is source-bound (the Data
  Intake Validation predicate); the Source Digest travels as a locator to Derivation Plan,
  Program Planning, Program Data Preparation, the Evidence Inventory, Manuscript Draft and
  Review; the Source Formula Ledger travels as its index to Data Auto Acquisition only when
  no current Data-Need input requires it; Calculation-Need Check no longer registers the
  Theory Derivation Addendum, Data Auto Acquisition, or Data Upload Manifest bodies (their
  precedence facts stay in the Current Data Authority Precedence JSON it still carries);
  Claim Decisions receives the Derivation Review as the reviewText-stripped transport
  handoff (the Manuscript Review handoff's rule); and the Evidence Inventory's superseded
  optional bodies (Program Data Preparation, Program Planning Handoff, Idea Report,
  Programming Plan, Theory Derivation Addendum, Derivation Plan, Data-Need Check, Data
  Contract, Data Auto Acquisition) travel as locators while every accepted authority stays
  complete (the Literature Survey travels through the unconditional inventory-stripped
  handoff described below). A predicate the engine cannot evaluate resolves the rule to
  the complete attachment. No content is summarized, ranked, or rewritten.
- The literature set reaches the manuscript-facing calls in one representation, through
  unconditional transport handoffs of the Manuscript Review handoff's family (not policy
  table rows; a legacy record without the projected key projects to itself). Manuscript
  Draft receives the compiled `references.bib` with one entry per key (bibtex reports a
  repeated key and uses its first entry; `stageSavedBibliographyForLatexCompilation`
  stages the same reduction, so the prompt copy and the compiled database expose the same
  citable key set), the API-authored citation plan projected to every bucket field plus
  each reference's `bibtexKey`, `title`, `year`, `doi`, and `note` (the note is the
  abstract; `url`, `source`, `authors`, and `journal` are the database entry's fields), and
  the selected reference records only when at least one record is not represented by
  those two (a key outside the database, or a note that is neither empty, an engine key
  note, nor byte-identical to a plan note); the decision is exact key and byte-equal note
  membership, never per record. Manuscript Draft and the Evidence Inventory receive the
  Literature Survey with `referenceInventory` omitted and every other field verbatim
  (`referenceAssessments`, carry-forward numbers, companion candidates, citation plan,
  open questions, coverage, limitations; the omission is registered in the projection
  registry). Manuscript Review receives the selected references with rows whose key the
  manuscript cites, the compiled `.bbl` lists, or the citation plan assigns complete
  (a `note` byte-identical to the row's `abstract` dropped) and every other row reduced to
  `candidateNumber`, `bibtexKey`, `title`, and `year`, in the original order and count,
  top-level triage fields verbatim; when neither manuscript nor `.bbl` keys are available
  the complete file is attached. Journal-Fit Review does not carry the survey.
- Same-call duplicates are removed at the prompt copy only; every disk artifact keeps its
  schema and bytes. The accepted Derivation Review reaches every call that attaches it
  (Program Data Preparation, Computation Review, Evidence Inventory, Manuscript Draft,
  Final Report, Derivation Plan repair, Derivation Execution, Program Planning Handoff, the
  paper readiness check, and - through the evidence bundle - Manuscript Review and
  Journal-Fit Review; Claim Decisions through the policy table) through one shared
  transport handoff: the embedded `reviewText` JSON copy is removed and split per key -
  entries byte-identical to the top-level field are dropped, every other entry is carried
  verbatim under `apiAuthoredReviewFieldsNotInRecord` - with the record's SHA-256 in
  `transportDeduplication`; a copy of the handoff is written as
  `autophysicist-output/<session>/derivation-review-handoff/derivation-review-handoff.json`,
  the entry keeps the record path as `recordPath`, and a record without a JSON copy is
  attached as before. The Evidence Inventory sends the selected idea as identity
  provenance only when the attached Idea Report carries the idea id (the complete idea is
  that report's entry), and Claim Decisions points at the registered Calculation-Need Check
  JSON instead of repeating its scope subset. The Program Planning Handoff prompt copy of
  the bootstrap replaces a top-level value byte-identical to a registered body with
  `{ $duplicateOf, sha256 }` (the correction ledger), omits `authoritativeArtifactPaths`
  (each path is the sourcePath of its registered artifact), and prints the prior-execution
  inventory only during a repair; the Program Data Preparation prompt copy of the bootstrap
  carries every coverage item's `itemId`, `category`, and `sourcePointer` without its text
  (the value at that pointer in the attached Programming Plan JSON; the disk bootstrap and
  the validator keep it). Journal-Fit Review reuses the Manuscript Review input audit's PDF
  inspection when the recorded `inputIdentity` (SHA-256 of every audit input) equals its
  own, and its call copy of the audit omits the per-page reading-order text
  (`AP_MANUSCRIPT_AUDIT_PAGE_TEXT=1` restores it; the disk audit and Manuscript Review
  always keep it). Data Intake Validation no longer echoes the payload path list (every
  payload is registered with its exact sourcePath) and registers the candidate-only
  discovery excerpts only when the bundle carries a non-empty excerpt. Derivation Execution
  prints a Derivation Review repair note as a pointer to the attached Previous Derivation
  Review JSON only when the note is byte-equal to one the engine composed from that record;
  the stored notes and the checkpoint fingerprint are untouched. Computation Review receives
  the accepted Program Data Preparation record as the pointer-replacement projection:
  `dataBindingManifest` and `codeGenerationHandoff` become `{ sourcePath, sha256 }` pointers
  only when byte-identical to the Program data-binding manifest and the Code Generation
  Handoff JSON the same call registers explicitly (the handoff and the Source Formula Ledger
  are now named upstream entries, `required=false`, ahead of the execution evidence);
  `planCoverageManifest` and every other field stay verbatim, no key is omitted, and the
  replacement is registered in the projection registry (`pointerReplacedKeys`). Evidence
  discovery treats the program directory's mirror families mechanically - the staged
  immutable inputs under `.autophysicist-artifacts/{sources,inputs}/`, the prepared-data
  copies (`program-data-preparation.json`, `program-data-preparation/*`), and the session's
  own records nested as `autophysicist-output/<session>/` - by registering them after every
  non-mirror file (so an upstream record or an executed-path copy is the canonical body and
  the mirror its `AP_ARTIFACT_REFERENCE` alias; the staged ledger copy becomes an alias of
  the explicit ledger entry) and by registering a file whose bytes equal an upstream record
  the call carries in transformed form (the complete Program Data Preparation, the
  Derivation Review with its `reviewText`, a policy-projected contract) as an engine pointer
  body naming that attachment instead of a second, untransformed copy; a mirror with unique
  bytes (an explicitly bound historical revision) is still registered in full. The call's
  copy of the mechanical program-file catalog is the compact prompt copy - one row per
  non-cache file (`relativePath`, `byteSize`, `sha256`, `dispositionCode`; equal hashes
  mark byte-identical files), cache directories folded to one row each with a file count,
  and the disposition legend once - while the on-disk `program-file-catalog.json` keeps every file
  with every field (schema unchanged); the `figureAudit` schema shows the entry shape once
  and the review still returns one entry per selected figure.
- The Theory Derivation Addendum call inlines its two records compact and projected
  (`server/src/services/workflow/theoryAddendumInput.ts`; the disk records are unchanged).
  The accepted finalized Derivation Execution artifactJson travels as a field subset whose
  omitted top-level keys are frozen and registered with a reason - the Data/Program handoff
  lists the Addendum requirements already forbid in a theory section (`dataRequirements`,
  `computationTargets`, `checks`) and the call's own transport flags (`continuationItems`,
  `stage`, `serializationStatus`) - while `coverageManifest`, `sourceRegressionManifest`,
  the convention lock, the algebra audit, and every other field stay verbatim, and
  `sourceDependencyClosure` becomes a locator index that keeps `sourceEntryId`,
  `dependencyRole`, and `sourceLocator` for every entry of every role in the original order
  (`reason` and `downstreamUses` omitted; the prompt states the index rule and that the
  complete record is the Derivation Execution JSON at the header's source path). The passed
  Derivation Review travels as the reviewText-stripped transport handoff (per-key split,
  differing entries carried under `apiAuthoredReviewFieldsNotInRecord`) minus a frozen list
  of engine-written record metadata (`id`, `createdAt`, the selected idea/plan/derivation
  identity and titles, reviewer model and label, `validationMode`, `localTemplateUsed`,
  `reviewedArtifacts`, `authorshipBoundary`, the retry bookkeeping `repairAttempt`,
  `maxRepairAttempts`, `forcedProceedAfterMaxRepairs`, `allowedToProceed`, and
  `dataIntakeStatus`); every API-authored review field is kept verbatim, and the test
  asserts both that each frozen key is engine-assigned and that none of the contract's
  required review keys is frozen. Both bodies carry a transport header (schema version,
  the workspace-relative artifact locator of the complete record - the shared Derivation
  Review handoff's path form, the same for the absolute derivation path and the persisted
  relative review path - SHA-256 of the complete pretty-printed record, the omitted keys);
  a record whose top-level key equals a header key is a mechanical error, never a silent
  header overwrite. The accepted-checkpoint fingerprint is `theory-derivation-addendum-v4`:
  it hashes the projected bodies and the citation anchor, so a review re-saved with only a
  new `createdAt` or a re-serialized `reviewText` does not force a fresh generation; an
  in-flight session whose checkpoint carries the earlier fingerprint regenerates once.
- The LaTeX phase of the dual-artifact transport is local-first for stages that register a
  deterministic renderer through `renderLocalReportLatex`, for the report-class stages in
  the frozen table `LOCAL_FIRST_REPORT_LATEX_STAGE_RENDERER_LABELS` (route reason
  `stage_default_generic`; the binding names the renderer `generic_renderer`, never a
  stage renderer), and for every report-class stage under `AP_LOCAL_REPORT_LATEX=1`. A
  label enters the table only after the archived accepted artifactJson of that stage
  renders and passes the mechanical gates at an acceptance rate of at least 80%; labels
  below the gate keep the API LaTeX phase. The table default's own pre-check is
  mechanical: an accepted artifactJson whose prose strings carry TeX markup (a control
  word, an unbalanced `\(` or a `\[` delimiter, or an inline `$...$` span; LaTeX-source
  keys and short TeX fragments the renderer already sets verbatim or in math mode are not
  counted, and neither is a balanced one-line inline-math span `\( ... \)` matching
  `LOCAL_FIRST_INLINE_MATH_SPAN_RE` - the generic renderer passes such a span through
  verbatim, so the scan masks every balanced span before counting the residual markers
  around it) beyond
  `LOCAL_FIRST_REPORT_LATEX_TEX_BEARING_STRING_LIMIT` is routed to the API serializer
  because the generic renderer would print such strings as escape residue. When the route
  is local-first (the strip keys off the resolved route - a stage renderer, the table
  default, or `AP_LOCAL_REPORT_LATEX=1` - not off the table alone), the JSON phase goes
  out with the LaTeX-authoring rule and the schema's example `pdfLatex` member stripped
  from its own copy of the stage messages (`stripLatexPhaseRuleForLocalFirst`: only the
  prompt text before the first immutable artifact marker, never a message carrying a
  single-call contract schema marker, never the reuse hash or the completeness repair),
  and the call-input manifest records `latexRuleStrippedForLocalFirst`; the API LaTeX
  phase that a declined local render falls back to still carries its own copy of the
  rule. The renderer is pure presentation of the accepted
  artifactJson: it copies fields, prints engine-held counts, keeps the accepted order, and
  never ranks, summarizes, reclassifies, or rewrites content. Its pre-check (an
  unrenderable artifact shape returns no document) only chooses the transport path - it
  never rejects the artifact and never enters `validateArtifactJson`. Every local render
  is gated by the same mechanical checks the API document faces (the stage fidelity
  callback, the prose-math tripwire, the foreign-identifier check) plus a LaTeX compile
  probe that now runs for every local render by default (`AP_LOCAL_LATEX_COMPILE_PROBE=0`
  limits it to promoted display-math blocks). A rejected local render is persisted in the
  dual-artifact audit directory as `local-render-rejection.json` (mechanical reasons, the
  route, the renderer, the rejected document's hash) beside `rejected-local-render.tex`,
  and the phase proceeds to the API serializer; the binding record states truthfully
  which path produced the accepted LaTeX (`latexLocalFirst`, `localFirstRoute`,
  `localRenderer`, or the rejection summary). The generic renderer typesets identifier
  fields (keys ending in url, doi, bibtexKey, identifier, signature, version, hash, or an
  `id` suffix at a camelCase/snake_case boundary - never an ordinary word ending in "id")
  and identifier-shaped values (scheme URLs, DOIs, prefixed identifiers, multi-segment or
  dotted paths, file names with an extension, multi-segment snake_case labels) in
  `\nolinkurl`/`\texttt` with brace-free escapes rather than prose escaping; a bare
  ratio, pair, or label such as `1/2`, `N/A`, or `Note:` stays prose. The
  Literature Survey renderer prints the open questions as the first section so each
  label's first occurrence is its own entry, lists every carry-forward and preserved
  source-context reference exactly once as `Candidate <n>.` in the accepted order, adds
  a non-carried comparator provenance block for every non-carried candidate an open
  question names, and sets identifier-shaped titles in `\texttt` with the reversible `\_`
  escape (never `\textunderscore`). The generic renderer's provenance banner is
  route-aware: a local-first render states that it was rendered deterministically from
  the accepted machine artifact; only the API-serialization fallback branches keep the
  "API could not complete" wording, and the exporter's compile fallback states that the
  API-authored presentation did not compile. The accepted binding's transport
  (`local_deterministic_render` or `separate_json_and_latex_api_calls`) is reported to the
  stage through the `onDualArtifactBinding` audit callback; the response envelope stays
  `{ artifactJson, pdfLatex }`. Report-class exporters hand `writeWorkflowPdfFallback` the
  accepted artifactJson as a `localFallback`: when the API-authored LaTeX does not compile
  after its one bounded syntax repair, the accepted artifact is rendered by the local
  transport renderer (probe sentinels resolved, promoted math downgraded on a failed
  probe) and the stage proceeds - a presentation failure is neither a stage failure nor a
  trigger for the degraded-artifact directive, and is recorded only as the audit field
  `generationRun.presentationFailure` (stage label, transport, the rejected document's
  hash, the compile-error excerpt), with the rejected document kept verbatim as the
  `<stem>.rejected.tex` sidecar beside the replaced `<stem>.tex` so the hash stays
  checkable; a residual failure of the local render itself still throws as before. The
  binding's transport reaches every report-class exporter (the back-half payload helper
  returns it as `latexTransport`; the chair-failover stages capture it through the
  callback), and a local deterministic render skips the API-authored typography repairs
  and every API proofread/syntax-repair call - there is no API author to ask; manual
  submissions carry no transport and keep the API-authored path. The one-round LaTeX faithfulness
  repair no longer reproduces the rejected document: each defect that names a token
  present in the rejected document (a foreign identifier, a tripwire escape sample, a
  fidelity label or token) is shown with a bounded window around that token's first
  occurrence, an omission-type defect carries no excerpt, and the accepted artifactJson
  stays complete. Derivation Execution stays with the API serializer by
  default.
- The current persistent-identity presentation uses ORCID through `orcidlink` on the author
  name.
- At an exhausted scientific gate the current UI aliases are `1`/`continue` for the
  registered caveated-forward action, when the gate class permits it, and `2`/`rerun` for an
  explicit extra execution of the API-selected repair route. Semantic control identities,
  not these aliases, govern stored decisions.
- The implemented no-selectable-candidate exception keeps `1`/`continue` paused and
  exposes explicit `close`/`internal closure` (also `内部结案`/`结案`) for an immutable
  engine-owned internal run-control record. It neither selects an excluded candidate nor
  creates a scientific Final Report. An explicit `2`/`rerun` may reopen the recorded
  Idea Generation repair without resetting the exhausted automatic budget; ordinary
  retry, restart, polling and Auto Research cannot reopen it. UI completion distinguishes
  this terminal from unexecuted downstream stages and from publication readiness.
- New Repair Receipts carry an engine-computed, versioned target-payload binding with
  separate raw file hashes. The payload domain excludes receipt self-reference and
  explicitly identified engine metadata, never scientific issue classifications or
  substantive findings. Valid no-change responses stop at the existing repair checkpoint
  without another format call, scientific-budget consumption or originating-gate closure.
  Historical accepted receipt bytes retain their original version and meaning.
- Model image input is disabled; visual inspection uses local previews and hash-bound human
  obligations.

---

# Normative Protocols

These protocols are binding but subordinate to the Governing Laws. They refine cross-stage
implementation semantics and may never override a Law; current operating values belong in
the lower-authority Implementation Profile.

## Protocol CALL — Complete calls and capacity fallback

Each scientific stage MUST use one complete call whenever its stage-scoped authoritative
input and requested output fit the effective budget supplied by the active Implementation
Profile. Logical sections, equations, modules, figures, conceptual subtasks, or program files
are not by themselves reasons to split a call, and code generation first requests one
complete runnable package when it fits.

Budget arithmetic uses the smaller of the project ceiling and a provider's declared real
capability, so a smaller model is never sent a request the provider would truncate. Raw
request bytes, JSON escaping, file size, and character count are not token limits. Preflight
uses the active profile's tokenizer or conservative estimate, and provider-returned usage is
authoritative when available.

Input chunking is permitted only when the measured complete prompt exceeds that computed
input budget. Neither latency nor a large byte count is evidence of a token-limit failure. A
large input is not fragmented, summarized, or demoted to on-demand-only merely because it is
big. **Cost, elapsed time, implementation convenience, and the presence of several
conceptual subtasks never trigger fragmentation while a complete call still fits.**

When one call cannot fit, fallback splitting is lossless, hash-addressed,
coverage-accounted, resumable, and assembled into one complete stage artifact. If a response
reaches the provider output limit, a transport retry may reuse but never exceed the effective
maximum; output continuation or splitting is required when the artifact cannot fit. A merged
stage may use at most the bounded conditional continuation count in the active profile after
a measured length limit or structurally incomplete transport. It returns a complete
replacement artifact or hash-tracked complete assembly and is not a separate stage, review,
or scientific repair opportunity.

Transport retries and token-limit fallbacks preserve the same scientific task and accepted
upstream state; they never consume a gate's scientific repair budget. Model calls use the
active profile's bounded retries, backoff, and jitter. Length limits, service errors, and
malformed envelopes remain distinct transport classes so exemptions are decidable.

Usage is recorded per stage and gate. A configured spend ceiling may pause at the next safe
checkpoint, but cost pressure never authorizes evidence loss, scientific scope change, or
fragmentation of a call that fits.

## Protocol ARTIFACT — Artifact classes and persistence

Scientific machine artifacts and scientific verdict content are model-authored JSON.
Workflow and control state — including run ownership, commit tokens, heartbeats, hashes,
counters, and terminalization — is mechanically maintained by the engine. Control state may
bind and protect scientific authority but may never author, reinterpret, or grant scientific
merit; scientific content may never claim execution permission or mutate control history.
Human-readable scientific artifacts are model-authored LaTeX/TeX, subject to the narrow
transport-only rendering exemption stated in Stage Contract 5 and Protocol ROBUST.
Executable research programs are Python. Generated figures are PDF.

Every saved workflow file has exactly one operational class. `canonical` is current machine
authority, executable assets, source and data evidence, and accepted outputs eligible for a
downstream handoff. `presentation` is human-readable renderings that stay openable but are
never auto-loaded into scientific context. `history_debug` is superseded revisions, repair
history, checkpoints, logs, compiler intermediates, and audit records — preserved, never
auto-loaded.

Classification is non-destructive and mechanical: it moves, deletes, summarizes, and
rewrites nothing. The current workflow pointer and immutable hashes determine authority; a
convenient filename or a recent modification time never promotes a file to `canonical`.
Catalogs retain all three classes for provenance, while default list, read, state-pack
coverage, and stage handoffs expose only `canonical`. A non-canonical file participates in
a later stage only through an explicit contract that promotes the exact immutable artifact
for that call.

Each session maintains an atomic `artifact-classification.json` inventory. Directory
cleanup and retention are separate post-run operations and never occur during an active
workflow.

Transaction namespaces and sidecars such as `.pending`, `.backup`, `.rollback`, `.tmp`, and
their profile-declared equivalents are not workflow artifacts and belong to none of the three
operational classes. Physical visibility during an atomic commit does not make a file durable
history or authority. Classification rebuilds exclude them and remove stale transient entries
from older inventories; recovery reconciles the transaction before catalog refresh.

A TeX/LaTeX input stays registered when it is the sole accepted scientific authority. It
may be omitted as a presentation duplicate only when the corresponding machine-readable
JSON authority is registered in the same call and exists byte-for-byte on disk.

**Persistence is exhaustive and pinned by contract.** The workflow rebuild enumerates every
declared top-level field explicitly, has no whole-object top-level spread, and normalizes on
save as well as load. A conformance test compares declared state with actual rebuild
assignments, counts only genuine top-level properties, and names every omission. A field is
not implemented until save, reload, migration, and interrupted-transaction tests preserve it.

Standing exemptions, which the same test verifies rather than trusts:
`manuscriptFigurePaths` and `manuscriptFigureDisposition` are absent from the rebuild and
recovered from disk when undefined. If either is dropped, the test also requires its
compensating recovery to still exist.

Persisted session and workflow schemas are explicitly versioned. Migrations are monotonic
and mechanical, preserve artifacts and repair counters, and never reinterpret science; an
unknown newer schema fails closed.

## Protocol STATE — State-machine integrity

Stage acceptance is a single persistent transaction: artifact writes, classification,
workflow pointers, and gate counters commit together, so a crash can never leave a repair
executed but uncounted or an artifact accepted but unreferenced. Session persistence uses
atomic temp-write-and-rename, and any new persistence path preserves that property.

Each session has one writer at a time. Every driver — UI turn, Auto Research, recovery
resume — enters through the same serialized advancement path. Provider calls that may be
retried after a timeout carry idempotent semantics: a retry must not produce two competing
accepted artifacts for one stage attempt.

Reading a session is side-effect free. Auto Research recovery is an explicit resume
operation; UI startup, session listing, and session reads never schedule work. Auto
Research's default is an Implementation Profile value; changing the default never turns a
passive read into a resume action.

Every persisted generation run has one stable `runId`, one live runtime owner, and one
authority commit token. A `running` record with no live owner is an orphan: startup recovery
reconciles it immediately, atomically, and idempotently before new work is accepted, marks the
run terminal without altering previously committed scientific authority, and preserves the
recovery evidence. A live owner must never be interrupted by orphan recovery. Every callback,
timeout handler, and completion transaction is fenced by the expected `runId`; stale work
cannot commit into a replacement run.

Scientific commit authority and runtime-control metadata are distinct. The authority token
contains the active scientific state, run kind and identity, accepted authority fingerprints,
and status fields whose change would make a result stale. Heartbeats, progress text, polling
timestamps, and bounded timeout extensions are operational control and do not change
scientific authority. They cannot release a lock, authorize a different run, or make a stale
candidate current. A null or failed commit terminalizes the same run before releasing its
owner; it never leaves an unowned `running` record.

A workflow stage may contain several provider turns, including Artifact Access, machine-artifact
authorship, and presentation serialization. The owning inline request or background run receives
one fresh bounded lease window only after a real provider response or a durable checkpoint. Status
text, polling, and heartbeats never renew that lease. Thus a progressing multi-call stage is not
clipped by the deadline measured from its first turn, while a silent provider still stops after
one configured window and can never keep a run alive indefinitely.

Cross-stage invalidation is model-declared and locally executed: the artifacts made stale
by a repair are listed explicitly in the route artifact, and local code invalidates exactly
that set — it never computes semantic staleness itself. Returning upstream invalidates only
what that repair made stale; independent accepted evidence stays preserved and addressable.

Model provenance is recorded per artifact: every dual-artifact binding stores the authoring
model identity, so mixed-model runs stay auditable. Switching models never resets a counter
and never erases provenance.

## Protocol REPAIR — The repair protocol

Every automatic or operator-requested scientific return uses one protocol:

`Review Verdict -> Canonical Repair Packet -> Target Revision -> Repair Receipt -> Originating Gate Recheck`

The packet has a stable repair ID, source-gate identity, the exact selected target route,
an independent attempt number, stable issue IDs, and role-tagged evidence with path, byte
size, and SHA-256. It preserves the complete verdict and, where revision rather than
regeneration is intended, the exact failed artifact as a read-only baseline. Exact UTF-8
content is preserved; a local paraphrase is never the repair authority. The packet survives
stage changes, restarts, model switches, polling, and concurrent writes; a newer packet
explicitly supersedes an older one and may not silently erase it.

Every target-stage call receives the active packet and returns a receipt classifying every
issue ID as addressed or unresolved exactly once and identifying the revised artifacts. The
mechanical echo fields — repair ID, packet hash, verdict hashes, revised-response hash —
are facts the engine already owns and are engine-injected; model-supplied values for them
are informational. A receipt naming a *different* repair ID or packet hash is rejected as
stale or cross-run. The model remains the sole author of the receipt's scientific content.

After the receipt is recorded, unrelated intermediate stages receive only a compact repair
lineage: identity, hashes, stable issue IDs and text, receipt classifications, and immutable
paths. The complete verdict and failed baseline are not injected into every call, and
neither is duplicated in free-form notes. Both are restored for the originating gate's
recheck. Compact lineage never closes, rewrites, summarizes, or weakens a finding.

Verdict artifacts are immutable evidence from the revision that was reviewed. Their
equation, block, claim, coverage, and route IDs stay version-scoped unless the current
authority explicitly preserves both the stable ID and the scientific meaning. Current-stage
authority artifacts define the current object registry; historical verdict records are
never merged into it.

Every verdict is keyed to a mechanical gate fingerprint covering the active Research
Contract Bundle version, target signature, reviewed artifact hashes, evidence-envelope hash,
gate-contract version, and active repair lineage. Reviewer identity is provenance but does
not by itself create a new scientific object. Conflicting verdicts over one fingerprint create
`unresolved_verdict_conflict` and enter the single Verdict Adjudication Gate. Its input is the
complete immutable set of conflicting verdicts and every stable issue ID for that fingerprint;
its output is one independently addressable model-authored adjudication artifact that resolves
each issue or preserves it as unresolved. This is not another sampled reviewer, receives no
new scientific repair budget, and cannot omit an inconvenient verdict. An ordinary later pass
may not overwrite the conflict. Local code validates complete coverage and never takes a
majority vote or chooses the most permissive verdict.

A revision target receives the smallest complete authority set needed to act: current
accepted upstream authority, compact claim semantics where claim IDs are used, the
immutable verdict, and the read-only failed baseline. Broad source bundles are not repeated
unless the model explicitly routes to source reinspection. For a code repair, the
orchestrator freezes the exact failed package, the outputs named by the program contract or
runtime record, runtime metadata, and the validation verdict into one hash-addressed
evidence set before resetting downstream state — and must not sweep unrelated files from a
shared directory into it. **Every code-authoring call then receives that evidence set
together with the active packet**; an evidence set that is assembled and never delivered
is a cost with no benefit. Historical code checkpoints are reusable only when their
recorded packet hash matches the active repair exactly.

A stage-local revision note is independent of the packet: an empty or absent stage-local
note never deactivates, replaces, supersedes, or closes the packet and its unresolved
issues. A stage-specific repair-context snapshot is current only when its session ID, repair
ID, packet hash, target route, attempt, and upstream-authority fingerprint all match, and
a packet that already has a receipt additionally requires the matching Repair Receipt; a
file's existence at a conventional path never activates stale repair evidence.

Local code validates only receipt identity, hash coverage, and issue-ID completeness. Only
the originating gate's explicit passing verdict closes a repair; absence of a receipt or a
recheck is never success. Activating a packet and clearing its source-gate decision is a
durable transaction boundary — checkpoint cleanup updates the same in-memory route
transaction and must not publish an intermediate session that can lose the packet, receipt,
route, or position.

## Protocol ROUTE — Routing and the missing-route pause

The model selects the scientific owner of a repair, from the scientific root cause and not
from the remaining retry count. An exhausted counter changes workflow control only, never
the diagnosis or the route. Local code executes recognized structured routes and never
infers a route from prose keywords.

A missing or unrecognized route pauses **without** consuming a repair opportunity, because
the scientific verdict is incomplete. The engine issues one route-completion request carrying
the unchanged verdict, legal route enum, and current gate registry entry. If the route remains
missing, the state becomes `paused_missing_route`; Auto Research stops, no budget is consumed,
and only an explicit rerun of the same gate or internal closure is legal. Regeneration,
confirmation, a neighbouring route, restart, or polling cannot substitute for the missing
scientific decision.

At an exhausted `review_verdict` gate the semantic controls are `continue_with_caveat` and
`rerun_registered_repair`; the active Implementation Profile may bind short aliases.
`rerun_registered_repair` is an explicit extra scientific repair and never resets or reopens
the automatic budget. A further failure returns to the same exhausted decision. At a
`non_substitutable_authority`, `hard_scientific_fork`, `operational_safety`, or
`paused_missing_route` state, continuation is
absent unless that gate's registry entry defines a different truthful terminal. Auto Research
may take `continue_with_caveat` only where the registered class permits it; otherwise it
pauses, retargets through an authored route, or closes internally. No scheduler, polling
recovery, restart path, or UI alias may bypass the registry disposition or a monotonic
counter.

The sole cross-class liveness control is explicit operator
`continue_diagnostic_only` after the registered scientific budget is exhausted. It records
the receipt and may traverse downstream implementation paths solely to test them and assemble
an internal Final Report. It does not change the originating verdict, satisfy a dependency,
activate a Research Contract Bundle, authorize Auto Research continuation, or permit a
submission-candidate terminal. UI/API aliases may map an explicit operator `continue` to this
control only when they expose the diagnostic-only consequence before dispatch; the persisted
receipt and caveat, not the alias text, determine semantics. A later genuine pass for the same
target signature is the only way to remove the diagnostic restriction.

Progress is stage-based and evidence-based. A generated file alone never proves a stage
passed.

## Protocol ROBUST — Real-API robustness

The design goal is asymmetric on purpose: a strong model must be able to complete the whole
pipeline, and a weak model must fail with bounded loss and a resumable checkpoint — never
an unbounded loop, never a silent corruption. "Any model completes everything" is
explicitly not the goal, because manuscript-grade authorship is a genuine capability floor.
Formatting alone may not stop a run. A declared context window too small to receive a
lossless, load-bearing Source request is a model-capability failure and stops safely at the
durable checkpoint rather than authorizing semantic compression as evidence.

- **Local-first report serialization.** Because Phase 2 of the dual-artifact pipeline is
  transport-only, the active profile may render report-class PDFs locally by default,
  skipping the API LaTeX call. The manuscript document does not travel through this pipeline
  and always keeps authorial LaTeX. The binding record marks every locally rendered product.
- **Transport-only local fallback.** A phase defined as pure mechanical serialization of an
  already-accepted machine artifact must never stop the pipeline: after the one bounded
  repair fails, local code renders the accepted artifact deterministically and marks the
  product `rendered_by_local_fallback`. This does not violate Law 1, because the content is
  byte-derived from an artifact the model authored and the workflow accepted. **Scientific
  stages never take a local fallback.** A plain document is acceptable; a locally invented
  judgment is not.
- **Bounded machine-artifact repair.** Before a dual-output artifact is accepted, local code
  may verify only its required transport fields and current-call coverage manifest. An
  incomplete machine artifact is returned once with the exact mechanical defects and the
  original Artifact Store access; local code never fills missing scientific fields. LaTeX
  serialization begins only after the machine artifact passes the structural contract. This
  obeys Law 6: one completeness-repair round per stage per run, after which the failure
  counts toward that stage's cross-rerun fuse and the registered gate disposition applies.
- **Minimal degraded schema, with a guaranteed terminal.** The degraded-artifact request
  uses the simplest schema in the pipeline, so the bounded-forward path stays usable by the
  weakest model that reached it. When even that call fails mechanically, the guaranteed
  terminal is a locally rendered degraded-state record: a mechanical listing of the missing
  inputs and affected claim IDs, explicitly marked as non-scientific content — the same
  exemption class as the transport-only fallback. **Termination is never contingent on the
  capability that just failed.**
- **Model fallback chain.** A configured fallback model may retry once after transport or
  capability failure without consuming scientific budget. A completed scientific failure is
  not transport: using another model to change it is a scientific rerun governed by Law 6 and
  the unchanged-evidence conflict rule.

## Protocol REVIEW — Review independence

The high-leverage gates — Derivation Review, Computation Review, Manuscript Review,
Evidence Synthesis — SHOULD use a different model than the stage author when more than one
model is configured, and MUST run in a fresh context without conversational carry-over from
authoring. Each verdict records the reviewing model identity and
`reviewIndependenceStatus=independent_model | same_model_fresh_context`, with a reason for the
fallback. Same-model review remains valid when no independent model is configured, but it may
not be described as independent evidence.

Verdict Adjudication MUST receive the complete immutable conflict set in a fresh context. If
an uninvolved configured model is available, it SHOULD use a model that authored none of the
conflicting verdicts. Otherwise it records
`reviewIndependenceStatus=same_model_fresh_context` and the reason and must not describe the
adjudication as independent evidence. The adjudicator identity, independence status, input
verdict hashes, and complete stable-issue coverage are stored in the adjudication artifact and
carried into the Final Report.

Scope may be revised when evidence cannot support the original target, but local code must
not downscope science merely to make the pipeline complete.

## Protocol CHANGE — Change governance

**AP-CHG-001 — Fix the class, not the instance.** A defect reported at one site is scanned for
at every site of the same class before it is called fixed. Silent classes — dropped fields,
unenforced contracts, unreported rejection, stale authority, duplicated enums, transaction
sidecars, and unreachable routes — require a recorded class-wide audit.

**AP-CHG-002 — Compatibility protects conformant behaviour, not accidental acceptance.** A
change preserves every path that conformed to the prior Charter and Profile unless its change
record declares a semantic compatibility break. A path that passed only because a requirement
was unenforced, authority was inferred, a field was dropped, or a gate was bypassed is not
protected; withdrawing that acceptance is a defect correction. Every change to pass/fail,
scientific authority, evidence, gate class, route, exhaustion, invalidation, persistence, or
terminal product includes a before/after behaviour matrix and cites the governing law.

**AP-CHG-003 — Versions describe semantic impact.** Charter versions are semantic:

- `MAJOR` changes a Governing Law, authority boundary, required stage artifact, gate
  disposition, outcome meaning, or compatibility of a conformant session;
- `MINOR` adds a backward-compatible requirement, optional capability, stage, gate, or field
  without changing existing conformant outcomes; and
- `PATCH` changes wording, diagnostics, rationale, or tests without changing scientific
  meaning, routing, acceptance, persistence, or terminal behaviour.

Implementation Profile values are versioned separately, but a profile change that alters
scientific meaning or eligibility also requires the appropriate Charter change.

**AP-CHG-004 — Existing sessions migrate explicitly.** A schema, Profile, or Charter migration
is mechanical, monotonic, atomic, and hash-preserving. Its receipt names source and target
versions, affected requirements and fields, before/after authority fingerprints, and every
invalidated downstream artifact. Migration never rewrites, summarizes, newly approves, or
newly rejects model-authored science by local inference. Unknown newer versions fail closed.

**AP-CHG-005 — Projections change together.** A change is incomplete until the Charter,
Requirement and Gate Registries, schemas, prompt contracts, types, validators, persistence
rebuild, recovery, UI controls, architecture description, and conformance tests agree or are
explicitly not applicable. Adding a field requires save/reload/migration evidence; adding a
route requires reachability and recovery evidence; adding a gate requires exhaustion,
restart, and invalidation evidence.

**AP-CHG-006 — A regression test must fail before the fix.** A test added with a fix is
negative-tested against the pre-fix implementation or an equivalent preserved defect fixture.
Its failure names the actual defect class. Persistence, transaction, and recovery changes
also test interrupted and resumed execution.

**AP-CHG-007 — A proposal is attacked before it is trusted.** Every semantic or cross-cutting
change receives an adversarial review whose task is to refute it. The review checks domain
neutrality, authority boundaries, evidence loss, target-signature freshness, gate class,
repair budgets, persistence, restart and migration, operator ambiguity, and concrete
counterexamples where the proposed predicate or route gives the wrong result. The reviewer,
unresolved objections, and disposition are recorded.

**AP-CHG-008 — Adoption is atomic.** Editing this file does not by itself activate a version.
Adoption occurs only when registries and conformance tests pass, the implementation commit and
Profile version are recorded, and new sessions bind to the version atomically. A partially
implemented version may be reviewed as a candidate but must not be advertised as conformant.

---

# Non-Normative Rationale and Incident Record

This section explains where requirements came from. It grants no exceptions and defines no
runtime behaviour.

- Actionable batch validation arose from repeated retries where the author was told a value
  was invalid without receiving the legal vocabulary or complete defect set.
- Exhaustive persistence and repair-lineage checks arose from declared fields that were
  written in memory but omitted by the explicit rebuild, silently erasing active context.
- Inert ambiguity arose from checkpoints where unrecognized text reached destructive or
  approval-bearing branches.
- The bounded repair policy arose from both unbounded scientific loops and their mirror:
  forced termination that disguised failure as success.
- Structured ambition arose from live runs where exhorting significance did not change the
  output class; audited obligations did.
- Temporal authority and target signatures arose from attempts to validate immutable Target
  artifacts against novelty evidence that did not exist when those Targets were authored.
- Canonical primary-paper identity arose from counting arXiv, DOI, and provider aliases as if
  they were different screened papers.
- Transaction-namespace exclusion and generation-run ownership arose from transient sidecars
  and orphaned `running` records becoming visible to otherwise correct catalog or recovery
  logic.

Incident details belong in versioned engineering records linked by requirement or change ID,
not in normative paragraphs.
