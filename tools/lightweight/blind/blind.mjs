#!/usr/bin/env node
// Command line of the blind-author harness (docs/lightweight/blind-procedure.md). Every command prints one
// JSON value on standard output; a refusal prints {"stopped":true,"code":...,"error":...} on standard error
// and exits with 1. Nothing runs on import of the library modules; this file is the only entry point.
// Commands of one run are run one at a time: a command that changes the run holds the run lock, and a second
// one started meanwhile is refused with RUN_LOCKED (never run them in parallel tool calls).
//
//   init           --run DIR --relay-runtime DIR [--relay-origin http://127.0.0.1:PORT] --model ID
//                  [--tasks-root DIR] --transcripts DIR [--transcripts DIR ...] [--rotation N] [--canary-record FILE]
//                  [--packets-root DIR]   (a new directory outside the run for the packets; default <run>/packets)
//                  [--author-model ID]    (the model every author must run on; default claude-opus-5-5)
//                  [--allow-workflow-dispatch]   (tests and self-tests only: an author started by the Workflow tool is not a finding)
//                  [--relay-finish-reason-sidecar]   (the relay was started with its finish-reason sidecar switch on,
//                                  AP_LIVE_RELAY_FINISH_REASON_SIDECAR=1: a head of a cut answer is relayed as length; prepare-run.mjs
//                                  sets it for a new blind instance; blind-procedure.md section 5)
//                  [--program-tool-selftest]   (M11b attempt 1: the run's requests may offer a tool that runs programs, so
//                                  verify-author-selftest requires a tool-offering self-test; prepare-run.mjs sets it for every run it prepares)
//                  [--stop-gates]   (M11b attempt 3, owner decision Q3 (a), (b): run.json stopGates { contamination, acceptanceLost } both on:
//                                  a contaminated chained audit (rule D7) or a close that can never meet passedExceptClosed (rule D8) stops
//                                  the run: claim and redispatch refuse with CONTAMINATION_STOP or ACCEPTANCE_LOST, next gives contamination_stop
//                                  or acceptance_lost_stop with the pre-written steps, status reports it; prepare-run.mjs sets it for every run it prepares;
//                                  review fixes chunk 2: D8 also stops it on a published request whose audit has findings audit-final finds again
//                                  for good, audit_findings_permanent, and its deployment records must show the attempt-3 checks, stopGateChecks;
//                                  review fixes chunk 5: and on a published request whose engine call can take no answer any more and saved
//                                  none, call_answer_never_saved)
//                  [--misjudgement-hold]   (M287 part A, owner decision H4 of 2026-10-29; needs --stop-gates: run.json misjudgementHold
//                                  { rules: [unverifiable_tool_error, unverifiable_tool_result], maxPerRun: 1 } and harnessPin, the LF-normalized
//                                  sha256 of each tools/lightweight/blind/*.mjs: a D7 stop whose every entry is of those rules is held, not ended
//                                  (claim and redispatch refuse with CONTAMINATION_HOLD, next gives misjudgement_hold with the hold's steps), and
//                                  publish, audit, claim, redispatch and abandon-author refuse with HARNESS_CHANGED while the harness differs
//                                  from the pin; prepare-run.mjs sets both for every new run it prepares)
//   begin          --run DIR --label TEXT [--takeover --reason TEXT]
//   next | status  --run DIR   (a run with stopGates: both report the stop gates; next names a stop and its steps first, and offers no
//                  claim or rotate while a request is published and not yet audited, auditPending; M287 part A, H2: next shows each queued
//                  and dispatched request's engine call deadline, deadline, and in a run not stopped turns wait_or_redispatch, abandon_or_close
//                  and claim of a request at deadline risk into close_keep_acceptance with the standard close order, steps; owner decision H4:
//                  a held run's next names misjudgement_hold first, with its phase, steps and endInstead, and after a reaudit resume_after_hold
//                  until the resume is chained; status reports contamination.hold or holdNotGranted)
//   inspect-boundary --run DIR  (one fresh load and Stop evaluation shared by status/next; read-only observation,
//                  not an author permit or an atomic snapshot; refuses if the observed boundary changes)
//   progress       --run DIR   (cheap head/namespace observation only; does not replay historical evidence,
//                  qualify an author, or authorize a next action; use for repeated progress checks)
//   intake         --run DIR --epoch K
//   claim          --run DIR --epoch K --req req-NNNN [--accept-deadline-risk TEXT]   (refused in a run stopped by D7 or D8, before anything
//                  is written; review fixes chunk 1: in a run with stopGates, refused with AUDIT_PENDING while a request is published and not yet
//                  audited; M287 part A, owner decision H2: returns the request's engine call deadline when its records give one, and is refused
//                  with CLAIM_DEADLINE_RISK, nothing written, when less time is left before it than a new author is given (max(p90 of the run's
//                  published authors' own times, the previous same-stage author's x 1.25, 20 min) + 3 min), unless --accept-deadline-risk gives
//                  why (recorded as deadlineRisk in the claim file and the chain record); next then gives close_keep_acceptance with the
//                  standard close order; owner decision H4: a held run refuses with CONTAMINATION_HOLD, and a pinned run whose harness
//                  differs from its pin with HARNESS_CHANGED, as publish, audit, redispatch and abandon-author do)
//   publish        --run DIR --epoch K --req req-NNNN [--accept-spawn-difference REASON] [--reclaim REASON]
//   audit          --run DIR --epoch K --req req-NNNN
//   redispatch     --run DIR --epoch K --req req-NNNN --reason TEXT [--accept-deadline-risk TEXT]   (refused as claim is; at deadline risk with
//                  REDISPATCH_DEADLINE_RISK, checked before the redispatch grace)
//   abandon-author --run DIR --epoch K --req req-NNNN --transcript FILE --reason TEXT   (an attempt that produced no answer)
//   reaudit        --run DIR --epoch K --req req-NNNN --reason TEXT --note TEXT [--owner-note TEXT]   (M287 part A, owner decision H4: in a held
//                  run, after the hold's steps 1-4 (requests closed, the task stopped, the rule fixed in audit.mjs or transcripts.mjs under a
//                  new rules version), the held request's audit by the new rules; it must clear exactly the held entries, refuse tampered
//                  texts and move no other audited request: then state/<req>/reaudit-1.json is chained (recovery reaudit) and next gives
//                  resume_after_hold; otherwise reaudit-refused-1.json is chained (recovery reaudit_refused), REAUDIT_REFUSED, and the run
//                  stops by rule D7. Refused before anything is written unless its preconditions hold (REAUDIT_*))
//   close          --run DIR --epoch K --req req-NNNN --reason TEXT   (M11a review fix batch 10: its authors' transcripts are chained and
//                  audited by audit-final; a close its authors did not force, an author that answered or was still working, is recorded
//                  with a notice: passedExceptClosed does not accept it. M11b attempt 3, a run with stopGates: whether the close can still meet
//                  passedExceptClosed is judged at the close and recorded in closed.json (acceptanceLost: the call no longer in flight, an
//                  author interrupted or given operator input, a close not forced; review fixes chunk 1: an author or abandoned attempt whose
//                  records already make it unclean, author_unclean, attempt_unclean); a lost one stops the run (rule D8), and so do, judged at
//                  each gate, what a closed author wrote after the close, a close interrupted before its chain record, and a queued or
//                  dispatched request whose engine call can take no answer any more (unknown, no_response_confirmed))
//   operator-input --run DIR --kind WORD --note TEXT [--engine-event lw-...#LINE ...]   (M11a review fix batch 9: the engine's record(s)
//                  of the input, a line of the task's run/events.jsonl, for an input made otherwise than by control; audit-final
//                  reconciles them; a control intent left by an interrupted control command is chained first)
//   break-lock     --run DIR --reason TEXT   (removes a lock left by a killed command; recorded in the chain)
//   audit-final    --run DIR   (M11a part B, audit rules v12: passed, and passedExceptClosed with the evidence of each closed request)
//   control        --run DIR --action stop|resume|pause|auto-on|auto-off|boundary|exit|archive|restore|regenerate|execution-config
//                  --task lw-... --note TEXT [--stage ID|none] [--exit ID [--model ID]] [--python PATH] [--req req-NNNN]
//                  [--request-limit N|none] [--cost-limit X|none] [--time-limit-ms N|none] [--reserve-requests N|none] [--reserve-cost X|none]
//                  [--reserve-time-ms N|none]   (M12b preparation part A, ruling E2 (a): the budget values of --exit adjust_budget, which
//                                  needs at least one and takes no --model; with any other action or exit they are refused; N an integer, X a
//                                  decimal number, none for no limit; the exit's body carries exactly the values given. Each action takes
//                                  only its own options (review fix batch 1: --stage boundary and regenerate, --exit and --model exit, --python
//                                  execution-config, --req any; auto-on takes no --model; review fix batch 2: --model only with --exit
//                                  retry_after_config_change or retry_with_larger_model, the exits whose engine reads it); an option the action
//                                  does not take, --model with another exit, or an option control does not know, is refused with INVALID_OPTION
//                                  before anything is written, sent or recorded: none is dropped unseen, by the harness or by the engine)
//                  (M11a part B, M10b H3/H11; control.mjs) one call of the instance's API with the release header, checked to be the
//                  run's instance first (nothing sent or recorded otherwise), recorded as operator input in the same step with the
//                  call and its answer; a refused call is recorded too and exits 1 (CONTROL_REFUSED, CONTROL_NO_ANSWER). Review fix batch 9:
//                  its intent is written before the call (a command killed after it leaves a trace), and the record names the engine's
//                  own record of the input (operatorEvents), which audit-final reconciles. Review fix batch 10: when the call was
//                  sent and the chain append then fails (CHAIN_RACE, a disk error), it exits 1 with CONTROL_NOT_CHAINED (the status and
//                  "do not run the same command again"; its answer is kept beside the intent and chained by the next operator-input or
//                  control) or CONTROL_CHAIN_FAILED (the input is chained, the record named)
//   place-canary   --file FILE --record FILE [--repository DIR]
//   probe-report   --prompt FILE --transcripts DIR [--transcripts DIR ...] [--dispatch-text FILE ...] [--canary-record FILE] [--since ISO] [--out FILE]
//   verify-author-selftest --run DIR --selftest DIR   (M9 step 0: a real Plan author walked claim -> Agent tool -> publish -> audit
//                  in the self-test run DIR, made after the run, whose offlineSelftest passes; each author's stop_reason and
//                  any truncated delivery are listed; recorded in <run>/deployment/; exit 1 when not passed; for a run made with
//                  programToolSelftest the self-test's request must have offered a tool that runs programs and its author must have
//                  run none: scripts/m11bToolSelftestPacket.ts makes such a self-test, blind-procedure.md section 10; M11b attempt 3: and no
//                  self-test author's transcript shows an instruction file injected into its context, check noInstructionFiles; and
//                  each records the context attachments beside which injections are recorded, check contextRecorded; M11b attempt 4,
//                  owner decision R2: for a run made with instruction v4, every self-test author called no tool but Read and the
//                  hand-back, check selftestReadOnly (the record lists each author's tool calls, readOnlySelftest); claim and
//                  redispatch refuse until the latest record shows it, and for good once a record shows a self-test author of the
//                  run calling another tool)
//   verify-probes  --run DIR --prompt FILE [--transcripts DIR ...] [--canary-record FILE] [--since ISO]   (M9 step 0: at least 3
//                  probes sent the prompt verbatim with the Agent tool after the run was created; recorded in <run>/deployment/;
//                  exit 1 when not passed; M11b attempt 3: no probe's transcript shows an instruction file injected into its context,
//                  check noInstructionFiles; each records the context attachments, check contextRecorded; all on one Claude Code
//                  build, check oneClaudeCodeVersion). A run made with requireDeploymentChecks (run-01) claims only after both have passed,
//                  together with prepare-run.mjs verify-instance and verify-first-call.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BlindError, readRegular, samePath, sha256, writeJsonExclusive } from "./common.mjs";
import { control, CONTROL_OPTIONS } from "./control.mjs";
import { readProgress } from "./progress.mjs";
import {
  abandonAuthor, audit, auditFinal, beginEpoch, breakLock, claim, closeRequest, initRun, intake, inspectBoundary, MISJUDGEMENT_HOLD, next, placeCanary, probeReport, publish, reaudit,
  recordOperatorInput, redispatch, status, STOP_GATES, verifyAuthorSelftest, verifyProbes, recordCodexLaunch, recordRejectedCompactionContinuation, recordRejectedReconnectContinuation,
} from "./run.mjs";

const REPEATABLE = new Set(["transcripts", "dispatch-text", "engine-event"]);
const FLAGS = new Set(["takeover", "allow-workflow-dispatch", "relay-finish-reason-sidecar", "program-tool-selftest", "stop-gates", "misjudgement-hold"]);
/** Deployment checks: a result that did not pass exits 1 (the run does not dispatch; stop and report). */
const VERIFICATIONS = new Set(["verify-author-selftest", "verify-probes"]);

export function parseArguments(argv) {
  const [command, ...rest] = argv;
  const options = { transcripts: [], "dispatch-text": [], "engine-event": [] };
  for (let index = 0; index < rest.length; index += 1) {
    const match = /^--([a-z][a-z-]*)(?:=(.*))?$/s.exec(rest[index]);
    if (!match) throw new BlindError("INVALID_OPTION", `Unexpected argument ${JSON.stringify(rest[index])}.`);
    const key = match[1];
    // A switch takes no value (post-M8 review: "--relay-finish-reason-sidecar=false" was recorded as on); leave it out to keep it off.
    if (FLAGS.has(key) && match[2] !== undefined) throw new BlindError("INVALID_OPTION", `--${key} is a switch and takes no value (${JSON.stringify(rest[index])}); leave it out to keep it off.`);
    if (FLAGS.has(key)) { options[key] = true; continue; }
    let value = match[2];
    if (value === undefined) { value = rest[index + 1]; index += 1; }
    if (value === undefined || value === "") throw new BlindError("INVALID_OPTION", `--${key} needs a value.`);
    if (REPEATABLE.has(key)) options[key].push(value);
    else if (Object.hasOwn(options, key)) throw new BlindError("INVALID_OPTION", `--${key} is given twice.`);
    else options[key] = value;
  }
  return { command, options };
}

const required = (options, ...keys) => { for (const key of keys) if (options[key] === undefined) throw new BlindError("INVALID_OPTION", `--${key} is required.`); };

export async function main(argv) {
  const { command, options } = parseArguments(argv);
  switch (command) {
    case "init": {
      required(options, "run", "relay-runtime", "model");
      let codex = {};
      if (options["author-channel"] !== undefined || options["codex-profile"] !== undefined) {
        required(options, "author-channel", "codex-profile");
        const file = path.resolve(options["codex-profile"]);
        codex = { authorChannel: options["author-channel"], codexProfile: { file, sha256: sha256(await readRegular(file)) } };
      }
      return initRun(options.run, { relayRuntime: path.resolve(options["relay-runtime"]), relayOrigin: options["relay-origin"] ?? null, relayModel: options.model,
        tasksRoot: options["tasks-root"] ?? null, transcriptRoots: options.transcripts.map(item => path.resolve(item)),
        rotation: options.rotation === undefined ? undefined : Number(options.rotation), canaryRecord: options["canary-record"] ?? null,
        packetsRoot: options["packets-root"] ? path.resolve(options["packets-root"]) : null, authorModel: options["author-model"] ?? undefined,
        allowWorkflowDispatch: options["allow-workflow-dispatch"] === true, relayFinishReasonSidecar: options["relay-finish-reason-sidecar"] === true,
        programToolSelftest: options["program-tool-selftest"] === true, ...(options["stop-gates"] === true ? { stopGates: STOP_GATES } : {}),
        ...(options["misjudgement-hold"] === true ? { misjudgementHold: MISJUDGEMENT_HOLD } : {}), ...codex });
    }
    case "begin": required(options, "run", "label"); return beginEpoch(options.run, { label: options.label, takeover: options.takeover === true, reason: options.reason ?? null });
    case "next": required(options, "run"); return next(options.run);
    case "status": required(options, "run"); return status(options.run);
    case "inspect-boundary": required(options, "run"); return inspectBoundary(options.run);
    case "progress": required(options, "run"); return readProgress(options.run);
    case "intake": required(options, "run", "epoch"); return intake(options.run, { epoch: Number(options.epoch) });
    case "claim": required(options, "run", "epoch", "req");
      return claim(options.run, { epoch: Number(options.epoch), req: options.req, acceptDeadlineRisk: options["accept-deadline-risk"] ?? null });
    case "publish": required(options, "run", "epoch", "req");
      return publish(options.run, { epoch: Number(options.epoch), req: options.req, acceptSpawnDifference: options["accept-spawn-difference"] ?? null, reclaimReason: options.reclaim ?? null,
        ...(options["codex-record-dir"] ? { codexRecordDir: path.resolve(options["codex-record-dir"]) } : {}) });
    case "reserve-codex-launch": required(options, "run", "epoch", "req", "claim-token", "record-dir");
      return recordCodexLaunch(options.run, { epoch: Number(options.epoch), req: options.req, claimToken: options["claim-token"], recordDir: path.resolve(options["record-dir"]) });
    case "record-rejected-compaction-continuation": {
      required(options, "run", "epoch", "req", "authorization-ref");
      const allowed = new Set(["run", "epoch", "req", "authorization-ref", "transcripts", "dispatch-text", "engine-event"]);
      if (Object.keys(options).some(key => !allowed.has(key)) || options.transcripts.length || options["dispatch-text"].length || options["engine-event"].length)
        throw new BlindError("INVALID_OPTION", "This recovery accepts only --run, --epoch, --req and one immutable --authorization-ref.");
      const reference = JSON.parse((await readRegular(path.resolve(options["authorization-ref"]))).toString("utf8"));
      return recordRejectedCompactionContinuation(options.run, { epoch: Number(options.epoch), req: options.req, authorizationRef: reference });
    }
    case "record-rejected-reconnect-continuation": {
      required(options, "run", "epoch", "req", "authorization-ref");
      const allowed = new Set(["run", "epoch", "req", "authorization-ref", "transcripts", "dispatch-text", "engine-event"]);
      if (Object.keys(options).some(key => !allowed.has(key)) || options.transcripts.length || options["dispatch-text"].length || options["engine-event"].length)
        throw new BlindError("INVALID_OPTION", "This recovery accepts only --run, --epoch, --req and one immutable --authorization-ref.");
      const reference = JSON.parse((await readRegular(path.resolve(options["authorization-ref"]))).toString("utf8"));
      return recordRejectedReconnectContinuation(options.run, { epoch: Number(options.epoch), req: options.req, authorizationRef: reference });
    }
    case "audit": required(options, "run", "epoch", "req"); return audit(options.run, { epoch: Number(options.epoch), req: options.req });
    case "redispatch": required(options, "run", "epoch", "req", "reason");
      return redispatch(options.run, { epoch: Number(options.epoch), req: options.req, reason: options.reason, acceptDeadlineRisk: options["accept-deadline-risk"] ?? null });
    case "abandon-author": required(options, "run", "epoch", "req", "transcript", "reason");
      return abandonAuthor(options.run, { epoch: Number(options.epoch), req: options.req, transcript: path.resolve(options.transcript), reason: options.reason });
    case "close": required(options, "run", "epoch", "req", "reason"); return closeRequest(options.run, { epoch: Number(options.epoch), req: options.req, reason: options.reason });
    case "reaudit": required(options, "run", "epoch", "req", "reason", "note");
      return reaudit(options.run, { epoch: Number(options.epoch), req: options.req, reason: options.reason, note: options.note, ownerNote: options["owner-note"] ?? null });
    case "operator-input": required(options, "run", "kind", "note"); return recordOperatorInput(options.run, { kind: options.kind, note: options.note, engineEvents: options["engine-event"] });
    case "break-lock": required(options, "run", "reason"); return breakLock(options.run, { reason: options.reason });
    case "audit-final": required(options, "run"); return auditFinal(options.run);
    case "control": {
      required(options, "run", "action", "task", "note");
      // M12b preparation part A (E2 (a)): every option control takes is passed on (CONTROL_OPTIONS, the budget values among them); any other
      // is refused before anything is written, sent or recorded (before, an option control did not take was dropped without a word). An
      // option control knows that the action does not take is control's own refusal (review fix batch 1, finding idx 0: optionsTaken).
      const others = Object.keys(options).filter(key => !CONTROL_OPTIONS.includes(key) && !(REPEATABLE.has(key) && options[key].length === 0));
      if (others.length) throw new BlindError("INVALID_OPTION", `control does not take ${others.map(key => `--${key}`).join(", ")}; it takes `
        + `${CONTROL_OPTIONS.map(key => `--${key}`).join(", ")}. Nothing was written, sent or recorded.`);
      return control(Object.fromEntries(CONTROL_OPTIONS.filter(key => options[key] !== undefined).map(key => [key, options[key]])));
    }
    case "place-canary": required(options, "file", "record"); return placeCanary({ file: options.file, record: options.record, repositoryRoot: options.repository ?? null });
    case "probe-report": {
      required(options, "prompt");
      if (!options.transcripts.length) throw new BlindError("INVALID_OPTION", "--transcripts is required.");
      const dispatchTexts = [];
      for (const file of options["dispatch-text"]) dispatchTexts.push(await fs.readFile(file, "utf8"));
      const report = await probeReport({ roots: options.transcripts.map(item => path.resolve(item)), promptText: await fs.readFile(options.prompt, "utf8"),
        dispatchTexts, canaryRecord: options["canary-record"] ?? null, since: options.since ?? null });
      if (options.out) await writeJsonExclusive(options.out, report);
      return report;
    }
    case "verify-author-selftest": required(options, "run", "selftest"); return verifyAuthorSelftest(options.run, { selftest: path.resolve(options.selftest) });
    case "verify-probes": required(options, "run", "prompt");
      return verifyProbes(options.run, { promptFile: path.resolve(options.prompt), transcriptRoots: options.transcripts.map(item => path.resolve(item)),
        canaryRecord: options["canary-record"] ?? null, since: options.since ?? null });
    default:
      throw new BlindError("INVALID_COMMAND", `Unknown command ${JSON.stringify(command)}; see the header of tools/lightweight/blind/blind.mjs.`);
  }
}

if (process.argv[1] && samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then(result => {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (VERIFICATIONS.has(process.argv[2]) && result?.passed === false) process.exitCode = 1;
  })
    .catch(error => {
      process.stderr.write(`${JSON.stringify({ stopped: true, code: error.code ?? "FAILED", error: error.message, ...(error.details !== undefined ? { details: error.details } : {}) })}\n`);
      process.exitCode = 1;
    });
}
