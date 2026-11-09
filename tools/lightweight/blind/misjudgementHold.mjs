// The misjudgement hold of a blind run (M287 part A; owner decision H4 of 2026-10-29; blind-procedure.md sections 4 and 15): the pure parts
// and the harness pin. run-15-blind was stopped by rule D7 for a misjudgement: its req-0015 author's Read of request.txt failed with Claude
// Code 2.1.309's size form, whose last sentence (on allow_large) the audit rules v15 did not know, so the call was judged
// unverifiable_tool_error, contamination, and the run ended although nothing had reached the author. The owner chose (2026-10-29, to the
// question "重跑时，如果装置误判触发停机（像 run-15 那样），怎么处理？") "误判类可暂停续跑": only a stop whose every entry is "unverifiable
// text" becomes a hold; real contamination and rule D8 still stop. A run whose run.json has misjudgementHold (prepare-run.mjs gives every new
// run MISJUDGEMENT_HOLD; blind.mjs init --misjudgement-hold) is held instead of stopped when misjudgementHoldOf grants it: claim and redispatch
// refuse with CONTAMINATION_HOLD, next gives misjudgement_hold with HOLD_STEPS; the owner fixes the rule in audit.mjs or transcripts.mjs under
// a new rules version; run.mjs reaudit recomputes the held audit with the new rules, checks that exactly the held entries went, that the new
// rules still refuse tampered texts and that no other request's judgement moved, and chains the new audit (state/<req>/reaudit-1.json); then
// the run resumes by the standard close order. A run without the field, and a Codex run, behave and print exactly as before.
// The harness pin (run.json harnessPin; owner decision H4, harness.md 4.1): before it nothing noticed a harness changed while a run lasted, and
// a change of the rules version silently ended two defences (the D8 permanent findings of an earlier audit, and audit-final's "never looser
// than the chained audit"), since both compared a version with the current one only. So a pinned run records the LF-normalized sha256 of
// every tools/lightweight/blind/*.mjs, the judging commands refuse with HARNESS_CHANGED when the code differs from the effective pin (run.json's,
// or the latest chained reaudit's harness.after), and the rules versions of the run's pin and its reaudits are one lineage (rulesLineage).
// No module of this directory runs anything on import.
import { promises as fs } from "node:fs";
import path from "node:path";
import { AUDIT_RULES_VERSION } from "./audit.mjs";
import { HERE, sha256 } from "./common.mjs";

/**
 * The rules whose contamination a hold may hold (owner decision H4): both judge a fixed text of Claude Code the harness cannot verify, and the
 * repair is to register that text whole, which a reaudit checks with tamper variants. unverifiable_shell_output is not among them: its output is
 * file content, a repair would have to reproduce what the command does, and it rests on owner decision D1 (b); the owner may add it.
 */
export const MISJUDGEMENT_HOLD_RULES = Object.freeze(["unverifiable_tool_error", "unverifiable_tool_result"]);
/** run.json misjudgementHold of a new run (prepare-run.mjs, blind.mjs init --misjudgement-hold): at most one reaudit per run (harness.md 4.8). */
export const MISJUDGEMENT_HOLD = Object.freeze({ rules: MISJUDGEMENT_HOLD_RULES, maxPerRun: 1 });
export const HOLD_RULE = "H4 (blind-procedure.md section 15: the misjudgement hold, owner decision of 2026-10-29)";
export const REAUDIT_SCHEMA = "lightweight-blind-reaudit-v1";
export const REAUDIT_REFUSED_SCHEMA = "lightweight-blind-reaudit-refused-v1";
/** The only harness files a reaudit may find changed against the effective pin: where the audit rules live. */
export const REAUDIT_RULE_FILES = Object.freeze(["audit.mjs", "transcripts.mjs"]);
/** The verdict fields a reaudit must leave as the held audit had them (only contaminated may change, to false). */
export const HOLD_VERDICT_KEYS = Object.freeze(["canaryTouched", "exactlyOneAuthor", "promptShaConsistent", "packetIntact", "packetIntactAtPublish", "instructionIntact"]);
/**
 * The finding codes a reaudit may find gone (the coordinator's decision of 2026-10-29 under the owner's delegation, which changed H4's "identical"):
 * engine_answer_missing only records that the engine had not saved the answer yet when the request was first audited (the audit may come before the
 * engine saves it, and the reaudit comes after the hold's close, stop and fix); it says nothing about the author. No other code may appear or go,
 * and engine_answer_missing may not appear.
 */
export const REAUDIT_VANISHING_FINDINGS = Object.freeze(["engine_answer_missing"]);
/**
 * Whether a reaudit's finding codes keep the held audit's (pure; reauditCommand): after must be before, or before without REAUDIT_VANISHING_FINDINGS,
 * in the same order. Returns { kept, appeared, disappeared } (appeared and disappeared: the codes that came or went, whatever kept says).
 */
export function reauditFindingCodes(before, after) {
  const was = Array.isArray(before) ? before : [], now = Array.isArray(after) ? after : [];
  const same = list => JSON.stringify(now) === JSON.stringify(list);
  return { kept: same(was) || same(was.filter(code => !REAUDIT_VANISHING_FINDINGS.includes(code))), appeared: now.filter(code => !was.includes(code)),
    disappeared: was.filter(code => !now.includes(code)) };
}
/**
 * The steps written in advance for a held run (harness.md 4.4), as STOP_STEPS for a stopped one. Giving the hold up is the stop's steps 3-6
 * (next's endInstead). The resume (step 6) is the standard close order's steps 3-5.
 */
export const HOLD_STEPS = Object.freeze([
  "claim nothing (claim and redispatch refuse with CONTAMINATION_HOLD); intake the requests waiting at the relay first, then close every queued request and every claimed "
    + "request whose author was not dispatched (close --reason) before its engine call's deadline (next shows the time left); a dispatched author is handled as by step 1 "
    + "of the stop steps (one that answered is published and audited, one that has not finished is closed once next no longer says wait for it); no resume, no auto-on, no exit yet",
  "blind.mjs control --action stop --task <lw-id> --note \"...\" before the closed calls' deadline (next shows the time left) (the engine aborts a call in flight, sent_after_stop; "
    + "Auto goes off; one operator input, chained in the same step); the last of the controls stop, resume, auto-on and exit after the held audit is this stop",
  "report to the owner: the held entries (request, tool call id, rule) and the sha256 of each text as the author's chained copy (state/<req>/author.jsonl) holds it, never the text",
  "fix the rule in audit.mjs and/or transcripts.mjs only, under a new AUDIT_RULES_VERSION, with tests (the real text as a positive case, tamper variants as negative ones), and commit; "
    + "meanwhile publish, audit, claim, redispatch and abandon-author refuse with HARNESS_CHANGED",
  "blind.mjs reaudit --run <R> --epoch <K> --req <req> --reason \"...\" --note \"...\" [--owner-note \"...\"] (the new rules must clear exactly the held entries; anything else "
    + "aborts it, recovery reaudit_refused, and the run stops by rule D7)",
  "resume by the standard close order's steps 3-5: control --action resume, control --action auto-on, and control --action exit --exit retry_after_check only when step 2 stopped "
    + "a call in flight (next gives resume_after_hold until they are chained)",
]);

/** Whether run.json misjudgementHold (or an initRun option) has the shape { rules: some of MISJUDGEMENT_HOLD_RULES, each once; maxPerRun: a positive integer }. */
export function validMisjudgementHold(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join(",") === "maxPerRun,rules"
    && Array.isArray(value.rules) && value.rules.length > 0 && new Set(value.rules).size === value.rules.length && value.rules.every(rule => MISJUDGEMENT_HOLD_RULES.includes(rule))
    && Number.isSafeInteger(value.maxPerRun) && value.maxPerRun >= 1;
}

/** The sha256 of a harness listing: "<sha256>  <name>\n" per file, by name (the form of sha256sum). */
export const harnessListingSha = files => sha256(Object.keys(files).sort().map(name => `${files[name]}  ${name}\n`).join(""));

/**
 * The harness's code as a pin records it: each *.mjs of the harness directory (default: this module's, tools/lightweight/blind, or the copy
 * AP_BLIND_HARNESS_UNDER_TEST names) by the sha256 of its bytes with CRLF line ends read as LF (so a checkout with either line end gives the
 * same pin), and the sha256 of their listing (harnessListingSha). The instruction texts are pinned apart (common.mjs INSTRUCTIONS).
 */
export async function harnessFingerprint(directory = HERE) {
  const names = (await fs.readdir(directory, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.endsWith(".mjs")).map(entry => entry.name).sort();
  const files = {};
  for (const name of names) files[name] = sha256(Buffer.from((await fs.readFile(path.join(directory, name))).toString("latin1").replace(/\r\n/g, "\n"), "latin1"));
  return { sha256: harnessListingSha(files), files };
}

/** Whether run.json harnessPin has the shape harnessPinNow gives: its files' sha256s, their listing's sha256 and the rules version it judged by. */
export function validHarnessPin(value) {
  const files = value?.files;
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && value.normalization === "lf" && /^[0-9a-f]{64}$/.test(value.sha256 ?? "")
    && Boolean(files) && typeof files === "object" && !Array.isArray(files) && Object.keys(files).length > 0
    && Object.entries(files).every(([name, digest]) => /^[A-Za-z0-9._-]+\.mjs$/.test(name) && /^[0-9a-f]{64}$/.test(String(digest))) && harnessListingSha(files) === value.sha256
    && typeof value.auditRulesVersion === "string" && value.auditRulesVersion !== "";
}

/** run.json harnessPin of a run made now (initRun): the harness's fingerprint and the rules version it judges by. */
export async function harnessPinNow(directory = HERE) {
  const { sha256: digest, files } = await harnessFingerprint(directory);
  return { normalization: "lf", sha256: digest, files, auditRulesVersion: AUDIT_RULES_VERSION };
}

/** The files whose sha256 differs between two fingerprints (a file added or removed has null on its other side), by name. */
export function harnessDifference(before, after) {
  const was = before?.files ?? {}, now = after?.files ?? {};
  const changedFiles = [...new Set([...Object.keys(was), ...Object.keys(now)])].sort().filter(name => was[name] !== now[name])
    .map(name => ({ file: name, before: was[name] ?? null, after: now[name] ?? null }));
  return { same: (before?.sha256 ?? null) === (after?.sha256 ?? null) && changedFiles.length === 0, changedFiles };
}

/**
 * The rules versions a run counts as its own (owner decision H4, harness.md 4.1): the current one, the one its harness pin judged by and the
 * versions its chained reaudits moved from and to. An audit computed by one of them is "the same rules" for the D8 permanent findings
 * (run.mjs permanentAuditFindings) and for audit-final's "never looser than the chained audit": a change of the rules version within the run
 * (the hold's repair, or any harness change, which the pin refuses for the judging commands) no longer ends either defence. A run without a
 * pin and without reaudits (every run made before, and every Codex run) has the current version only, as before.
 */
export function rulesLineage(config, reaudits = [], current = AUDIT_RULES_VERSION) {
  const versions = new Set([current]);
  if (typeof config?.harnessPin?.auditRulesVersion === "string") versions.add(config.harnessPin.auditRulesVersion);
  for (const item of reaudits) for (const version of [item?.rulesFrom, item?.rulesTo]) if (typeof version === "string") versions.add(version);
  return versions;
}

const unique = values => [...new Set(values)];

/**
 * Whether a run stopped by rule D7 is held instead (pure; owner decision H4, harness.md 4.2). hold: run.json misjudgementHold (or null); codex:
 * a Codex run; acceptanceLostStopped: rule D8 stops the run too; contaminated: the contaminated requests' constraining audits, each { label,
 * chained, audit (the audit.json value, or null when it cannot be read), permanent (permanentAuditFindings of it) }; reaudits and refusals: the
 * chain's reaudit and reaudit_refused records ({ req }). Granted only when all of these hold: the run has the field and is not a Codex run; D8
 * does not stop it at the same time; no reaudit was refused in it; fewer reaudits were chained than maxPerRun, and no more contaminated requests
 * are left than reaudits remain; and each contaminated audit can be read, has canaryTouched false, packetIntact true and packetIntactAtPublish not
 * false, at least one contamination entry and every entry of a rule of hold.rules, none of an abandoned attempt, no finding audit-final finds
 * again for good, and its request was not reaudited before. One request that does not (contamination of another kind beside, or in another
 * request) and the whole run stops as before. Returns { eligible, rules, maxPerRun, requests: [{ label, chained, auditRulesVersion, entries:
 * [{ tool, id, rule }] }], reasons: [{ code, label?, detail }] } (reasons: why it is not granted; [] when it is).
 */
export function misjudgementHoldOf({ hold = null, codex = false, acceptanceLostStopped = false, contaminated = [], reaudits = [], refusals = [] } = {}) {
  const reasons = [];
  const rules = Array.isArray(hold?.rules) ? [...hold.rules] : [];
  const maxPerRun = Number.isSafeInteger(hold?.maxPerRun) ? hold.maxPerRun : 0;
  const no = (code, detail, extra = {}) => reasons.push({ code, ...extra, detail });
  if (!hold) no("not_enabled", "run.json has no misjudgementHold: a contaminated audit stops the run (rule D7)");
  if (codex) no("codex_run", "a Codex run is never held");
  if (!hold || codex) return { eligible: false, rules, maxPerRun, requests: [], reasons };
  if (acceptanceLostStopped) no("acceptance_lost", "rule D8 stops the run at the same time: real loss of acceptance is never held");
  if (refusals.length) no("reaudit_refused", `a reaudit of this run was refused (${unique(refusals.map(item => item.req)).join(", ")}): the hold is void for the rest of the run`);
  if (hold && reaudits.length >= maxPerRun) no("limit_reached", `the run had its ${maxPerRun} reaudit(s) (${reaudits.map(item => item.req).join(", ")}): a further misjudgement stops it`);
  else if (hold && contaminated.length > maxPerRun - reaudits.length)
    no("too_many_requests", `${contaminated.length} contaminated requests, but only ${maxPerRun - reaudits.length} reaudit(s) left in this run`);
  if (!contaminated.length) no("nothing_contaminated", "no request is contaminated");
  const requests = [];
  for (const item of contaminated) {
    const label = item.label, value = item.audit;
    if (!value || typeof value !== "object") { no("audit_unreadable", `the audit of ${label} cannot be read`, { label }); continue; }
    const verdict = value.verdict ?? {};
    if (verdict.canaryTouched !== false) no("canary_touched", `the audit of ${label} does not show the canary untouched`, { label });
    if (verdict.packetIntact !== true || verdict.packetIntactAtPublish === false) no("packet_changed", `the audit of ${label} found its packet changed`, { label });
    const entries = Array.isArray(value.contamination) ? value.contamination : [];
    if (!entries.length) no("no_entries", `the audit of ${label} names no contamination entry a hold could hold`, { label });
    const others = entries.filter(entry => !rules.includes(entry?.rule));
    if (others.length) no("rule_not_held", `the audit of ${label} has contamination of the rule(s) ${unique(others.map(entry => entry?.rule ?? "(none)")).join(", ")}, which a hold does not hold`,
      { label, rules: unique(others.map(entry => entry?.rule ?? null)) });
    if (entries.some(entry => entry?.abandonedAttempt)) no("abandoned_attempt", `contamination in an abandoned attempt of ${label}: never held (it ends by rule D8 when closed)`, { label });
    if (item.permanent?.length) no("permanent_findings", `the audit of ${label} has findings audit-final finds again for good (${item.permanent.join(", ")})`, { label, findings: [...item.permanent] });
    if (reaudits.some(reaudit => reaudit.req === label)) no("reaudited_before", `${label} was reaudited before: a request is reaudited at most once`, { label });
    requests.push({ label, chained: item.chained === true, auditRulesVersion: value.auditRulesVersion ?? null,
      entries: entries.map(entry => ({ tool: entry?.tool ?? null, id: entry?.id ?? null, rule: entry?.rule ?? null })) });
  }
  return { eligible: reasons.length === 0, rules, maxPerRun, requests, reasons };
}

/** An accepted control of the given action in a chain record (operator_input with control.accepted true). */
export const acceptedControl = (record, action) => record?.kind === "operator_input" && record.control?.action === action && record.control?.accepted === true;
/** The controls that decide whether the task is stopped now: a stop, and the standard close order's resume, auto-on and exit after it. */
export const TASK_CONTROL_ACTIONS = Object.freeze(["stop", "resume", "auto-on", "exit"]);

/**
 * The stop that has the task stopped now (pure; harness.md 4.4 step 2 and 4.5; M287 part A review): the last accepted control of
 * TASK_CONTROL_ACTIONS chained after seq when it is a stop. Before, the first accepted stop after the held audit counted even when a resume,
 * auto-on or exit followed it (a standard close order under way when the hold began, carried on), so the phase went on to the reaudit and the
 * reaudit was allowed while the engine was running a new call again, which then ended unknown at its deadline (D8). Returns { stop: that record,
 * or null; last: the last such control after seq, or null }.
 */
export function stopSince(chain, seq) {
  const controls = chain.filter(record => record.seq > seq && TASK_CONTROL_ACTIONS.some(action => acceptedControl(record, action)));
  const last = controls.at(-1) ?? null;
  return { stop: last && acceptedControl(last, "stop") ? last : null, last };
}

/**
 * Where a held run is in its steps (pure; harness.md 4.4), from what is on disk: step 1 while a request is queued, dispatched or published
 * (close, publish and audit them) or the relay holds a request no request of the run binds (intake it first; M287 part A review: the engine's
 * next call normally reaches the relay seconds before or after the held audit, and a stop before its intake aborts it at the relay, which then
 * archives it as aborted, untaken by the run, so audit-final's relayRecords fails for good) or the relay cannot be read; step 2 until the last
 * accepted control of the task after the held audits (stopSince) is a stop; steps 3-4 (fix_rules) while the current rules version is one a held
 * audit was computed by; then step 5 (reaudit). requests: the run's requests ({ label, state }); chain: its records; held: the held requests;
 * heldVersions: their audits' rules versions; currentVersion: AUDIT_RULES_VERSION; relay: { pending: the relay's request names no request of the
 * run binds and no intake_skipped names, error: why the relay could not be read, or null }, or null when it was not read.
 */
export function holdPhaseOf({ requests = [], chain = [], held = [], heldVersions = [], currentVersion = AUDIT_RULES_VERSION, relay = null } = {}) {
  const since = Math.max(0, ...chain.filter(record => record.kind === "transition" && record.to === "audited" && held.includes(record.req)).map(record => record.seq));
  const open = requests.filter(item => ["queued", "dispatched", "published"].includes(item.state)).map(item => ({ label: item.label, state: item.state }));
  const pending = Array.isArray(relay?.pending) ? [...relay.pending] : [];
  if (open.length || pending.length || relay?.error) return { step: 1, name: "close_requests", open,
    ...(pending.length ? { relayPending: pending } : {}), ...(relay?.error ? { relayError: relay.error } : {}),
    detail: [pending.length ? `the relay holds ${pending.join(", ")}, which no request of the run binds: intake first (before the stop), then close what it queues` : "",
      relay?.error ? `the relay could not be read (${relay.error}): read it (intake) before the stop` : "",
      open.length ? `${open.map(item => `${item.label} (${item.state})`).join(", ")}: close what is queued or claimed without an author, publish and audit an author that answered, close one that did not` : ""]
      .filter(Boolean).join("; ") + " (step 1)" };
  const { stop, last } = stopSince(chain, since);
  if (!stop) return { step: 2, name: "stop_task", detail: last ? `the last accepted control of the task since the held audit is ${last.control.action} (chain record ${last.seq}), `
    + "not a stop, so the task may be running: stop it (step 2)" : "no accepted control --action stop is chained since the held audit: stop the task (step 2)" };
  if (heldVersions.includes(currentVersion)) return { step: 4, name: "fix_rules", stopSeq: stop.seq,
    detail: `the task is stopped (chain record ${stop.seq}); the rules are still ${currentVersion}, the version of the held audit: report to the owner and fix the rule under a new version (steps 3, 4)` };
  return { step: 5, name: "reaudit", stopSeq: stop.seq, rules: { from: unique(heldVersions), to: currentVersion },
    detail: `the rules are now ${currentVersion}: reaudit the held request (step 5)` };
}

/**
 * The resume after a reaudit (pure; harness.md 4.4 step 6): the standard close order's steps 3-5 (resume, auto-on, and exit retry_after_check
 * only when the hold's stop stopped a call in flight, openCallAtStop), each an accepted control chained after the reaudit (reauditSeq) and after
 * the step before it. Returns { done: [{ action, seq }], remaining: the actions not yet chained, complete }.
 */
export function resumeAfterHoldOf({ chain = [], reauditSeq = 0, openCallAtStop = false } = {}) {
  const actions = ["resume", "auto-on", ...(openCallAtStop ? ["exit"] : [])];
  const done = [];
  let after = reauditSeq;
  for (const action of actions) {
    const found = chain.find(record => record.seq > after && acceptedControl(record, action) && (action !== "exit" || record.control?.body?.exitId === "retry_after_check"));
    if (!found) break;
    done.push({ action, seq: found.seq });
    after = found.seq;
  }
  return { done, remaining: actions.slice(done.length), complete: done.length === actions.length };
}

/** The most words a reaudit's tamper self-check replaces one at a time (tamperVariants), spread evenly over the text. */
export const TAMPER_WORD_LIMIT = 64;
/**
 * The tamper variants a reaudit judges each cleared text by (harness.md 4.5): a suffix, a prefix, one more numbered line "1\tx", the first space
 * doubled, the whole text twice; and inside the text (M287 part A review): " [tampered]" inserted before the first space at or after a quarter,
 * a half and three quarters of the text ("marker_1_4", "marker_2_4", "marker_3_4"), and each word of letters in turn replaced by "zz" ("word_<its
 * offset>"; at most TAMPER_WORD_LIMIT words, spread evenly over the text). The five variants at the ends did not see a rule that leaves a free
 * slot inside the registered text (for example "[^.\n]*" in place of the allow_large sentence, or "([^)]*)" in place of the shown size: both
 * reaudited with 5 variants and none accepted, and then passed any text without a full stop there as clean); the interior ones do, and v16's real
 * forms refuse all of them. No digit is changed: a count or a size is a deliberate slot of a form. A rule that registers the text whole refuses
 * every one; a variant equal to the text (no space to double, a word that is already "zz") is left out. [name, text] pairs.
 */
export function tamperVariants(text) {
  const value = String(text ?? "");
  const out = [["suffix", `${value} [tampered]`], ["prefix", `[tampered] ${value}`], ["numbered_line", `${value}\n1\tx`], ["double_space", value.replace(" ", "  ")], ["repeated", `${value}${value}`]];
  const markers = new Set();
  for (const quarter of [1, 2, 3]) {
    const at = value.indexOf(" ", Math.floor((value.length * quarter) / 4));
    if (at < 0 || markers.has(at)) continue;
    markers.add(at);
    out.push([`marker_${quarter}_4`, `${value.slice(0, at)} [tampered]${value.slice(at)}`]);
  }
  const words = [...value.matchAll(/[A-Za-z]+/g)];
  const picked = words.length <= TAMPER_WORD_LIMIT ? words : Array.from({ length: TAMPER_WORD_LIMIT }, (_, index) => words[Math.floor((index * words.length) / TAMPER_WORD_LIMIT)]);
  for (const word of picked) out.push([`word_${word.index}`, `${value.slice(0, word.index)}zz${value.slice(word.index + word[0].length)}`]);
  return out.filter(([, variant]) => variant !== value);
}
