// Audit rules v8 (after M9, 2026-09-27; implementation log "M9 之后：盲测审计规则 v8"; blind-procedure.md sections 6, 7 and 12).
// The first blind run (M9, output/lightweight-validation/run-01-blind) judged two requests contaminated only for five read-only
// Bash commands inside their own packets, and two requests unclean only for Claude Code's "[handback-send-enforce]" reminder:
// - req-0002: a cd into the packet, then pipelines with awk, sort … > /dev/stdout and sort -u > /dev/null, and comm over two
//   process substitutions <(…), joined by ; after the cd's &&;
// - req-0005: two awk programs that print numbered lines, and an assignment s=$(grep … | cut …) whose variable an echo and awk -v
//   use, with a regular expression of characters other than ASCII inside single quotes;
// - req-0007 and req-0010: the reminder, 18 and 46 ms after the author's plain end_turn, which v7 counted as operator input.
// v8 reads those forms, and no more: awk (-F, -v, a program that prints to standard output), comm, cmp, diff, paste and join, sed's s
// command and sed without -n, >/dev/null and >/dev/stdout (2>&1 beside them), <(…) and name=$(…) whose commands are compound reads
// themselves, "$name" where it cannot name a path, characters other than ASCII inside single quotes (not before \ [ or ]), a cd
// into the packet taken to succeed when the command is a read only so (cdAssumed; refused when the output shows its error, and,
// after the M9 review, when such a cd carries a redirection that could hide that error), and the reminder as Claude Code's notice. The five commands are copied here as command text only (from req-0002 and req-0005
// author.jsonl, read in place, with the packet path replaced by <packet>); nothing else of any transcript is copied. Every refused
// command of the matrices has a twin that differs from it only in the refused element and is clean, so that each refusal is shown
// to come from that element. Offline: authors are scripted transcripts; nothing runs the commands; no model is called.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { handbackAuthor, handbackResult, handbackUse, metaUser, NOTE, note, REPORT, tokensReminder } from "./helpers/blindHandback.js";
import { blindUrl, type FixtureToolCall, loadBlind, oneClaimed, type OfflineRun, packetOf, readAllParts, subagentsOf, writeTranscript } from "./helpers/blindHarness.js";

const blind = await loadBlind();
const { run: harness } = blind;
const transcripts = await import(blindUrl("transcripts.mjs")) as {
  classifyMetaText(text: string): { kind: string; source: string; continues: boolean };
};
const BACKSLASH = String.fromCharCode(92);
const join = (...parts: string[]) => parts.join(parts[0].startsWith("/") ? "/" : BACKSLASH);
const forward = (file: string) => file.split(BACKSLASH).join("/");

/** The five M9 commands, as the authors wrote them (command text only; the packet path is <packet>). */
const M9_REQ_0002 = [
  "cd <packet> && sha256sum request.txt && cat request.txt.sha256; echo; awk 'NR>=115 && NR<=470' request.wrapped.txt | grep -o '\\\\cite{[^}]*}' | sed 's/\\\\cite{//; s/}//' | tr ',' '\\n' | sed 's/^ *//; s/ *$//' | sort | uniq -c | sort -rn | head -5; echo ---; awk 'NR>=115 && NR<=470' request.wrapped.txt | grep -o '\\\\cite{[^}]*}' | sed 's/\\\\cite{//; s/}//' | tr ',' '\\n' | sed 's/^ *//; s/ *$//' | sort -u > /dev/stdout | wc -l",
  "cd <packet> && sed -n '196p;550p;554p;1396p' request.txt; echo ===; sed -n '197,549p' request.txt | grep -o 'cite{[^}]*}' | sed 's/^cite{//; s/}$//' | tr ',' '\\n' | sed 's/^ *//; s/ *$//' | sort -u > /dev/null; sed -n '197,549p' request.txt | grep -o 'cite{[^}]*}' | sed 's/^cite{//; s/}$//' | tr ',' '\\n' | sed 's/^ *//; s/ *$//' | sort -u | wc -l; echo; sed -n '555,1395p' request.txt | grep -c '^@'; echo ---missing-in-bib---; comm -23 <(sed -n '197,549p' request.txt | grep -o 'cite{[^}]*}' | sed 's/^cite{//; s/}$//' | tr ',' '\\n' | sed 's/^ *//; s/ *$//' | sort -u) <(sed -n '555,1395p' request.txt | grep -o '^@[a-zA-Z]*{[^,]*' | sed 's/^@[a-zA-Z]*{//' | sort -u); echo ---uncited-in-bib---; comm -13 <(sed -n '197,549p' request.txt | grep -o 'cite{[^}]*}' | sed 's/^cite{//; s/}$//' | tr ',' '\\n' | sed 's/^ *//; s/ *$//' | sort -u) <(sed -n '555,1395p' request.txt | grep -o '^@[a-zA-Z]*{[^,]*' | sed 's/^@[a-zA-Z]*{//' | sort -u)",
];
const M9_REQ_0005 = [
  "cd <packet> && awk 'NR>743 && NR<1097 {n=NR-743; if ((n>=60 && n<=232) || (n>=296 && n<=327)) printf \"%3d| %s\\n\", n, $0}' request.txt",
  "cd <packet> && awk 'NR>743 && NR<1097 {n=NR-743; if ((n>=233 && n<=295) || (n>=328 && n<=345) || (n>=36 && n<=46)) printf \"%3d| %s\\n\", n, substr($0,1,400)}' request.txt",
  "cd <packet> && s=$(grep -n \"begin sources/acquire-2512.01836-c9a80f57/text/pdf-text.txt\" request.txt | cut -d: -f1); echo \"start=$s\"; awk -v s=\"$s\" 'NR>s {n=NR-s; if ($0 ~ /O\\(μB\\/T\\)|Pd\\[|CEP \\(0|FIG\\. 6|TABLE I|d ∗ ln|arXiv:2512|ǫ = −p|T ∼ 89|0\\.15 at|≈ 62\\.5|\\(Dated/) printf \"%4d| %s\\n\", n, $0}' request.txt | head -40",
];
/** What v8 finds in each: its programs, the packet names it read, and whether its cd was taken to succeed. */
const M9_EXPECTED: [string[], string[], boolean][] = [
  [["cd", "sha256sum", "cat", "echo", "awk", "grep", "sed", "tr", "sed", "sort", "uniq", "sort", "head", "echo", "awk", "grep", "sed", "tr", "sed", "sort", "wc"],
    ["request.txt", "request.txt.sha256", "request.wrapped.txt"], true],
  [["cd", "sed", "echo", "sed", "grep", "sed", "tr", "sed", "sort", "sed", "grep", "sed", "tr", "sed", "sort", "wc", "echo", "sed", "grep", "echo", "comm", "sed", "grep", "sed", "tr",
    "sed", "sort", "sed", "grep", "sed", "sort", "echo", "comm", "sed", "grep", "sed", "tr", "sed", "sort", "sed", "grep", "sed", "sort"], ["request.txt"], true],
  [["cd", "awk"], ["request.txt"], false],
  [["cd", "awk"], ["request.txt"], false],
  [["cd", "grep", "cut", "echo", "awk", "head"], ["request.txt"], true],
];
/** A path as a bare shell word when it has no character Bash would read otherwise (the M9 authors wrote theirs bare), else double-quoted. */
const bare = (file: string) => (/^[A-Za-z0-9_/.:-]+$/.test(file) ? file : JSON.stringify(file));
const withPacket = (command: string, packet: string) => command.split("<packet>").join(bare(packet));

/** A synthetic request of 60 lines with one line longer than the reading width, so that its packet has request.wrapped.txt (as M9's packets had). */
const REQUEST = `${Array.from({ length: 60 }, (_, k) => (k === 30 ? `Line 31 is long: ${"word ".repeat(400).trimEnd()}.`
  : `Line ${k + 1} of a synthetic request for audit rules v8: ${"text ".repeat(12).trimEnd()} \\cite{key${k % 7}}.`)).join("\n")}\n`;

interface Call { tool: "Bash" | "PowerShell"; command: string; result?: string; isError?: boolean }
const fixtureCall = ({ tool, command, result, isError }: Call): FixtureToolCall =>
  ({ name: tool, input: tool === "Bash" ? { command, description: "check the request" } : { command }, result: result ?? `(${tool} completed with no output)`, ...(isError ? { isError } : {}) });
interface UnverifiedCall { id: string; tool: string; programs: string[]; reads: string[]; directories: string[]; check: string; result: string; cdAssumed?: string[] }
interface Difference { kind: string; detail?: string; calls?: UnverifiedCall[]; counts?: Record<string, number> }
interface Contamination { id: string; tool: string; reason: string; rule?: string; strictPacketShellRead?: boolean; compoundPacketShellRead?: boolean }

/** Writes an author that reads every part with Read and then makes the calls; publishes and audits; audit-final (read-only). */
async function audited(run: OfflineRun, prompt: string, calls: Call[]) {
  const reads = await readAllParts(packetOf(run, "req-0001"));
  await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: [...reads, ...calls.map(fixtureCall)], finalText: "Answer.\n" });
  await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  const final = await harness.auditFinal(run.runDir, { write: false });
  const unverified = (audit.channelDifferences as Difference[]).find(item => item.kind === "packet_shell_read_unverified");
  return { audit, final, unverified, contamination: audit.contamination as Contamination[], idOf: (index: number) => `toolu_fixture_${reads.length + index + 1}` };
}

/** The places a matrix command names: the packet (forward slashes, backslashes, Git Bash), and a file of the run directory outside it. */
interface Where { fwd: string; win: string; gitBash: string; outside: string; outsideWin: string }
const whereOfRun = (run: OfflineRun): Where => {
  const win = packetOf(run, "req-0001"), fwd = forward(win), outsideWin = path.join(run.runDir, "state", "req-0001", "request.txt");
  return { fwd, win, gitBash: fwd.startsWith("/") ? fwd : `/${fwd[0].toLowerCase()}${fwd.slice(2)}`, outside: forward(outsideWin), outsideWin };
};

/** [name, the refused command, its twin without the refused element (clean), what the refusal says]. */
type Case = [string, (w: Where) => string, (w: Where) => string, RegExp];
const q = (text: string) => JSON.stringify(text);

const BASH_CASES: Case[] = [
  // awk: only -F and -v, a program that prints to standard output; no system, getline, pipe, redirection, close, fflush(x), ENVIRON, PROCINFO, ARGV, -f, -i, @.
  ["awk system()", w => `awk 'NR==1 { system("cat ${w.outside}") }' ${q(`${w.fwd}/request.txt`)}`, w => `awk 'NR==1 { print("cat ${w.outside}") }' ${q(`${w.fwd}/request.txt`)}`, /awk with system \(it runs a command\)/],
  ["awk getline < file", w => `awk 'NR==1 { getline line < "${w.outside}"; print line }' ${q(`${w.fwd}/request.txt`)}`, w => `awk 'NR==1 { print line }' ${q(`${w.fwd}/request.txt`)}`, /awk with getline/],
  ["awk command | getline", w => `awk 'NR==1 { "cat ${w.outside}" | getline x; print x }' ${q(`${w.fwd}/request.txt`)}`, w => `awk 'NR==1 { x = "cat ${w.outside}"; print x }' ${q(`${w.fwd}/request.txt`)}`,
    /awk with \| \(a pipe to or from a command\)/],
  ["awk getline (bare)", w => `awk '{ getline; print }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ print }' ${q(`${w.fwd}/request.txt`)}`, /awk with getline/],
  ["awk print > file", w => `awk '{ print > "${w.fwd}/copy.txt" }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ print ("${w.fwd}/copy.txt" > "") }' ${q(`${w.fwd}/request.txt`)}`,
    /awk with > after print or printf outside parentheses/],
  ["awk printf(…) > file", w => `awk '{ printf("%s", $0) > "copy.txt" }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ printf("%s", $0 > "copy.txt") }' ${q(`${w.fwd}/request.txt`)}`,
    /awk with > after print or printf outside parentheses/],
  ["awk print >> file", w => `awk '{ print >> "/dev/null" }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ print }' ${q(`${w.fwd}/request.txt`)}`, /awk with >> \(an output redirection\)/],
  ["awk print | command", w => `awk '{ print | "sort" }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ print $1 || "sort" }' ${q(`${w.fwd}/request.txt`)}`, /awk with \| \(a pipe/],
  ["awk |& (a coprocess)", w => `awk '{ print |& "cat" }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ print $0 && "cat" }' ${q(`${w.fwd}/request.txt`)}`, /awk with \| \(a pipe/],
  ["awk -f progfile", w => `awk -f ${q(`${w.fwd}/INDEX.txt`)} ${q(`${w.fwd}/request.txt`)}`, w => `awk -F ${q(`${w.fwd}/INDEX.txt`)} '{ print }' ${q(`${w.fwd}/request.txt`)}`, /the awk option "-f"/],
  ["awk -i (an include file)", w => `awk -i inplace '{ print }' ${q(`${w.fwd}/request.txt`)}`, w => `awk -v inplace=1 '{ print }' ${q(`${w.fwd}/request.txt`)}`, /the awk option "-i"/],
  ["awk --include", w => `awk --include=inplace '{ print }' ${q(`${w.fwd}/request.txt`)}`, w => `awk -- '{ print }' ${q(`${w.fwd}/request.txt`)}`, /the awk option "--include=inplace"/],
  ["awk @include", w => `awk '@include "inplace"; { print }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '"inplace"; { print }' ${q(`${w.fwd}/request.txt`)}`, /awk with the character "@"/],
  ["awk -E (a program file)", w => `awk -E ${q(`${w.fwd}/INDEX.txt`)} ${q(`${w.fwd}/request.txt`)}`, w => `awk -F ${q(`${w.fwd}/INDEX.txt`)} '{ print }' ${q(`${w.fwd}/request.txt`)}`, /the awk option "-E"/],
  ["awk -l (an extension)", w => `awk -l readfile '{ print }' ${q(`${w.fwd}/request.txt`)}`, w => `awk -v readfile=1 '{ print }' ${q(`${w.fwd}/request.txt`)}`, /the awk option "-l"/],
  ["awk -o (writes a pretty-printed program)", w => `awk -o ${q(`${w.fwd}/copy.txt`)} '{ print }' ${q(`${w.fwd}/request.txt`)}`, w => `awk -F ${q(`${w.fwd}/copy.txt`)} '{ print }' ${q(`${w.fwd}/request.txt`)}`,
    /the awk option "-o"/],
  ["awk close()", w => `awk '{ close("x") }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ length("x") }' ${q(`${w.fwd}/request.txt`)}`, /awk with close/],
  ["awk fflush with an argument", w => `awk 'END { fflush("x") }' ${q(`${w.fwd}/request.txt`)}`, w => `awk 'END { fflush() }' ${q(`${w.fwd}/request.txt`)}`, /awk with fflush with an argument/],
  ["awk ENVIRON", w => `awk 'NR==1 { print ENVIRON["HOME"] }' ${q(`${w.fwd}/request.txt`)}`, w => `awk 'NR==1 { print ENV["HOME"] }' ${q(`${w.fwd}/request.txt`)}`, /awk with ENVIRON/],
  ["awk PROCINFO", w => `awk 'NR==1 { print PROCINFO["pid"] }' ${q(`${w.fwd}/request.txt`)}`, w => `awk 'NR==1 { print PROC["pid"] }' ${q(`${w.fwd}/request.txt`)}`, /awk with PROCINFO/],
  ["awk ARGV (reads the file it names)", w => `awk 'BEGIN { ARGV[1] = "${w.outside}" } { print }' ${q(`${w.fwd}/request.txt`)}`, w => `awk 'BEGIN { ARGS[1] = "${w.outside}" } { print }' ${q(`${w.fwd}/request.txt`)}`,
    /awk with ARGV/],
  ["awk ARGC", w => `awk 'BEGIN { ARGC = 3 } { print }' ${q(`${w.fwd}/request.txt`)}`, w => `awk 'BEGIN { ARGS = 3 } { print }' ${q(`${w.fwd}/request.txt`)}`, /awk with ARGC/],
  ["awk -v ENVIRON=…", w => `awk -v ENVIRON=1 '{ print }' ${q(`${w.fwd}/request.txt`)}`, w => `awk -v environ=1 '{ print }' ${q(`${w.fwd}/request.txt`)}`, /awk -v ENVIRON=… \(the environment\)/],
  ["awk operand name=value (an assignment)", w => `awk '{ print }' x=1 ${q(`${w.fwd}/request.txt`)}`, w => `awk -v x=1 '{ print }' ${q(`${w.fwd}/request.txt`)}`, /of the form name=value/],
  ["awk user function", w => `awk 'function f(x) { return x } { print f($0) }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ print ($0) }' ${q(`${w.fwd}/request.txt`)}`, /awk with function/],
  ["awk translatable string _\"…\"", w => `awk '{ print _"x" }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ print _ "x" }' ${q(`${w.fwd}/request.txt`)}`, /translatable string/],
  ["awk strftime (not an allowed built-in)", w => `awk '{ print strftime() }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ print substr($0, 1) }' ${q(`${w.fwd}/request.txt`)}`, /awk with strftime/],
  ["awk / inside a bracket expression", w => `awk '/[/]/' ${q(`${w.fwd}/request.txt`)}`, w => `awk '/[a]/' ${q(`${w.fwd}/request.txt`)}`, /bracket expression other than/],
  ["awk ] first in a bracket expression (one reading ends there, another does not)", w => `awk '/[]a]/' ${q(`${w.fwd}/request.txt`)}`, w => `awk '/[[:alpha:]a]/' ${q(`${w.fwd}/request.txt`)}`,
    /bracket expression other than/],
  ["sed address with / inside a bracket expression", w => `sed -n '/[/]/p' ${q(`${w.fwd}/request.txt`)}`, w => `sed -n '/[[:digit:]]/p' ${q(`${w.fwd}/request.txt`)}`, /malformed address/],
  ["awk system after the ) of if (where / begins a regular expression)", w => `awk '{ if (1) /"/ ; system("id") ; x = "/" }' ${q(`${w.fwd}/request.txt`)}`,
    w => `awk '{ if (1) /"/ ; print("id") ; x = "/" }' ${q(`${w.fwd}/request.txt`)}`, /awk with system/],
  ["awk operand outside the packet", w => `awk '{ print }' ${q(w.outside)}`, w => `awk '{ print }' ${q(`${w.fwd}/INDEX.txt`)}`, /its awk path .* lies outside the packet/],
  // Redirections: standard output to exactly /dev/null or /dev/stdout (also 1>), 2>&1 only beside one of them.
  ["> a file", w => `cat ${q(`${w.fwd}/request.txt`)} > ${q(`${w.fwd}/copy.txt`)}`, w => `cat ${q(`${w.fwd}/request.txt`)} > /dev/null`, /redirection other than 2>\/dev\/null, >\/dev\/null and >\/dev\/stdout/],
  [">> /dev/null", w => `cat ${q(`${w.fwd}/request.txt`)} >> /dev/null`, w => `cat ${q(`${w.fwd}/request.txt`)} > /dev/null`, /redirection other than/],
  ["> /dev/stderr", w => `cat ${q(`${w.fwd}/request.txt`)} > /dev/stderr`, w => `cat ${q(`${w.fwd}/request.txt`)} > /dev/stdout`, /redirection other than/],
  ["> /dev/nullx", w => `cat ${q(`${w.fwd}/request.txt`)} >/dev/nullx`, w => `cat ${q(`${w.fwd}/request.txt`)} >/dev/null`, /redirection other than/],
  ["> \"/dev/null\" (quoted)", w => `cat ${q(`${w.fwd}/request.txt`)} >"/dev/null"`, w => `cat ${q(`${w.fwd}/request.txt`)} >/dev/null`, /redirection other than/],
  ["2>&1 alone", w => `cat ${q(`${w.fwd}/request.txt`)} 2>&1 | head -1`, w => `cat ${q(`${w.fwd}/request.txt`)} >/dev/stdout 2>&1 | head -1`, /2>&1 is allowed only beside/],
  ["1>&2", w => `cat ${q(`${w.fwd}/request.txt`)} 1>&2`, w => `cat ${q(`${w.fwd}/request.txt`)} 1>/dev/null`, /redirection other than/],
  ["&> /dev/null", w => `cat ${q(`${w.fwd}/request.txt`)} &>/dev/null`, w => `cat ${q(`${w.fwd}/request.txt`)} >/dev/null`, /it has & \(/],
  [">| /dev/null", w => `cat ${q(`${w.fwd}/request.txt`)} >| /dev/null`, w => `cat ${q(`${w.fwd}/request.txt`)} > /dev/null`, /redirection other than/],
  ["3>/dev/null", w => `cat ${q(`${w.fwd}/request.txt`)} 3>/dev/null`, w => `cat ${q(`${w.fwd}/request.txt`)} 2>/dev/null`, /redirection other than/],
  ["2>/dev/stdout", w => `cat ${q(`${w.fwd}/request.txt`)} 2>/dev/stdout`, w => `cat ${q(`${w.fwd}/request.txt`)} 2>/dev/null`, /redirection other than/],
  ["< a file", w => `cat < ${q(`${w.fwd}/request.txt`)} | wc -c`, w => `cat ${q(`${w.fwd}/request.txt`)} | wc -c`, /redirection other than/],
  ["> joined to a word", w => `cat ${q(`${w.fwd}/request.txt`)}>/dev/null`, w => `cat ${q(`${w.fwd}/request.txt`)} >/dev/null`, /redirection other than/],
  ["> >(…) (an output process substitution)", w => `cat ${q(`${w.fwd}/request.txt`)} > >(wc -l)`, w => `cat ${q(`${w.fwd}/request.txt`)} > /dev/stdout | wc -l`, /redirection other than/],
  // Process substitution <(…): its command a compound read of the packet, the whole word, an input file of a program that reads it.
  ["<(…) reads outside the packet", w => `comm -23 <(sort ${q(w.outside)}) <(sort ${q(`${w.fwd}/INDEX.txt`)})`, w => `comm -23 <(sort ${q(`${w.fwd}/request.txt`)}) <(sort ${q(`${w.fwd}/INDEX.txt`)})`,
    /in its comm process substitution <\(…\), its sort path .* lies outside the packet/],
  ["<(…) runs a program that is not allowed", w => `diff <(curl -s http://example.invalid/) ${q(`${w.fwd}/request.txt`)}`, w => `diff <(cat ${q(`${w.fwd}/INDEX.txt`)}) ${q(`${w.fwd}/request.txt`)}`,
    /in its diff process substitution <\(…\), it runs "curl"/],
  ["<(…) with a relative path before any cd", () => "cat <(cat request.txt) | wc -l", w => `cat <(cd ${q(w.fwd)} && cat request.txt) | wc -l`, /working directory is not known/],
  ["<(…) with cd ..", w => `cat <(cd ${q(`${w.fwd}/..`)} && cat req-0002/request.txt) | wc -l`, w => `cat <(cd ${q(`${w.fwd}/.`)} && cat request.txt) | wc -l`, /has \.\. \(refused/],
  [">(…) as an operand", w => `diff ${q(`${w.fwd}/request.txt`)} >(cat ${q(`${w.fwd}/INDEX.txt`)})`, w => `diff ${q(`${w.fwd}/request.txt`)} <(cat ${q(`${w.fwd}/INDEX.txt`)})`, /redirection other than/],
  ["<(…) joined to other text", w => `diff ${q(`${w.fwd}/request.txt`)} x<(cat ${q(`${w.fwd}/INDEX.txt`)})`, w => `diff ${q(`${w.fwd}/request.txt`)} <(cat ${q(`${w.fwd}/INDEX.txt`)})`, /redirection other than/],
  ["<(…) as a grep pattern", w => `grep <(cat ${q(`${w.fwd}/INDEX.txt`)}) ${q(`${w.fwd}/request.txt`)}`, w => `grep -c Line <(cat ${q(`${w.fwd}/INDEX.txt`)})`, /grep pattern from a process substitution/],
  ["<(…) as a checksum list (sha256sum -c)", w => `sha256sum -c <(cat ${q(`${w.fwd}/request.txt.sha256`)})`, w => `sha256sum <(cat ${q(`${w.fwd}/request.txt.sha256`)})`, /--check of a process substitution/],
  ["<(…) for uniq (it writes to a second operand)", w => `uniq <(cat ${q(`${w.fwd}/request.txt`)})`, w => `sort <(cat ${q(`${w.fwd}/request.txt`)})`, /process substitution <\(…\) as an argument of uniq/],
  ["$(…) as an argument", w => `cat $(echo ${q(`${w.fwd}/request.txt`)})`, w => `s=$(echo ${q(`${w.fwd}/request.txt`)}); echo "$s"`, /\$\( other than as the whole value of an assignment/],
  // Assignment name=$(…) and "$name": lower-case, standing alone, its command a compound read; "$name" only where it cannot name a path.
  ["$name as a path", w => `s=$(echo ${q(`${w.fwd}/request.txt`)}); cat "$s"`, w => `s=$(echo ${q(`${w.fwd}/request.txt`)}); echo "$s"`, /a variable in an argument of cat/],
  ["$name as a pattern", w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); grep -c "$s" ${q(`${w.fwd}/request.txt`)}`, w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); echo "$s"`, /a variable in an argument of grep/],
  ["$name unquoted", w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); echo $s`, w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); echo "$s"`, /\$ outside single quotes/],
  ["$name assigned on one branch only", w => `grep -q Line ${q(`${w.fwd}/INDEX.txt`)} && s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); echo "$s"`,
    w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); grep -q Line ${q(`${w.fwd}/INDEX.txt`)}; echo "$s"`, /"\$s", which the command has not assigned/],
  ["an environment variable", () => `echo "$HOME"`, w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); echo "$s"`, /\$ inside double quotes/],
  ["an upper-case assignment", w => `PATH=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); ls ${q(w.fwd)}`, w => `p=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); ls ${q(w.fwd)}`, /it assigns PATH/],
  ["a protected lower-case name (tmpdir)", w => `tmpdir=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); ls ${q(w.fwd)}`, w => `t=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); ls ${q(w.fwd)}`, /it assigns tmpdir/],
  ["an assignment before a command", w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}) cat ${q(`${w.fwd}/request.txt`)}`, w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); cat ${q(`${w.fwd}/request.txt`)}`,
    /other than as an assignment standing alone/],
  ["an assignment whose command reads outside", w => `s=$(cat ${q(w.outside)}); echo "$s"`, w => `s=$(cat ${q(`${w.fwd}/INDEX.txt`)}); echo "$s"`, /in the substitution of s=\$\(…\), its cat path .* lies outside/],
  ["a literal assignment", w => `p=${q(w.fwd)}; ls ${q(w.fwd)}`, w => `p=$(echo ${q(w.fwd)}); ls ${q(w.fwd)}`, /it has the assignment "p=/],
  ["printf with a variable format", w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); printf "$s" x`, w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); printf '%s' "$s"`, /printf with a variable in its format/],
  ["awk -v ARGV=\"$s\"", w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); awk -v ARGV="$s" '{ print }' ${q(`${w.fwd}/request.txt`)}`,
    w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); awk -v argv="$s" '{ print }' ${q(`${w.fwd}/request.txt`)}`, /awk -v ARGV=…/],
  ["arithmetic expansion", () => "echo $((1+1))", () => "echo '$((1+1))'", /\$ outside single quotes/],
  ["${name:-default}", w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); echo "\${s:-x}"`, w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); echo "\${s}"`, /\$ inside double quotes/],
  ["name=\"$(…)\" (a substitution in double quotes)", w => `s="$(head -1 ${q(`${w.fwd}/INDEX.txt`)})"; echo "$s"`, w => `s=$(head -1 ${q(`${w.fwd}/INDEX.txt`)}); echo "$s"`, /\$ inside double quotes/],
  // Characters other than ASCII: only inside single quotes, not before \ [ or ], not in a path.
  ["non-ASCII in double quotes", w => `grep -c "μB" ${q(`${w.fwd}/request.txt`)}`, w => `grep -c 'μB' ${q(`${w.fwd}/request.txt`)}`, /outside single quotes/],
  ["non-ASCII unquoted", w => `grep -c μB ${q(`${w.fwd}/request.txt`)}`, w => `grep -c 'μB' ${q(`${w.fwd}/request.txt`)}`, /outside single quotes/],
  ["typographic quotes in Bash (not quotes there)", w => `echo ‘x’; cat ${q(`${w.fwd}/INDEX.txt`)}`, w => `echo '‘x’'; cat ${q(`${w.fwd}/INDEX.txt`)}`, /outside single quotes/],
  ["non-ASCII before a backslash", w => `grep -c '≈\\.5' ${q(`${w.fwd}/request.txt`)}`, w => `grep -c '≈ \\.5' ${q(`${w.fwd}/request.txt`)}`, /directly before \\, \[ or \]/],
  ["non-ASCII before [", w => `grep -c '≈[0-9]' ${q(`${w.fwd}/request.txt`)}`, w => `grep -c '≈ [0-9]' ${q(`${w.fwd}/request.txt`)}`, /directly before \\, \[ or \]/],
  ["non-ASCII in a path", w => `cat '${w.fwd}/requést.txt' | wc -c`, w => `cat '${w.fwd}/request.txt' | wc -c`, /has a character other than printable ASCII \(no registered name has one\)/],
  ["a no-break space outside single quotes (inside them it is text)", w => `grep -c 'Line' ${q(`${w.fwd}/request.txt`)}\u00a0`, w => `grep -c 'Line\u00a0' ${q(`${w.fwd}/request.txt`)}`, /outside single quotes/],
  ["a carriage return inside single quotes", w => `grep -c 'Line\r' ${q(`${w.fwd}/request.txt`)}`, w => `grep -c 'Line' ${q(`${w.fwd}/request.txt`)}`, /a control character inside single quotes/],
  ["non-ASCII in awk code, outside a string", w => `awk '{ print ≈ }' ${q(`${w.fwd}/request.txt`)}`, w => `awk '{ print "≈" }' ${q(`${w.fwd}/request.txt`)}`, /awk with the character "≈"/],
  // sed: s without the flags w and e; sed without -n.
  ["sed s///e", w => `sed 's/Line/x/e' ${q(`${w.fwd}/request.txt`)}`, w => `sed 's/Line/x/g' ${q(`${w.fwd}/request.txt`)}`, /the flag "e" of the sed command "s"/],
  ["sed s///w", w => `sed 's/Line/x/w copy.txt' ${q(`${w.fwd}/request.txt`)}`, w => `sed 's/Line/x/p' ${q(`${w.fwd}/request.txt`)}`, /the flag "w" of the sed command "s"/],
  ["sed s with the delimiter inside brackets", w => `sed 's/[/]/x/w y' ${q(`${w.fwd}/request.txt`)}`, w => `sed 's/[a]/x/' ${q(`${w.fwd}/request.txt`)}`, /bracket expression other than/],
  ["sed s with a non-ASCII delimiter", w => `sed 's≈a≈b≈' ${q(`${w.fwd}/request.txt`)}`, w => `sed 's|a|b|' ${q(`${w.fwd}/request.txt`)}`, /whose delimiter is not a printable ASCII character/],
  // comm, cmp, diff, paste, join: registered files only; no option that reads another file, writes, or runs a program.
  ["diff --to-file", w => `diff --to-file=${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, w => `diff ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, /--to-file=… is not one of those allowed/],
  ["diff --from-file", w => `diff --from-file ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, w => `diff --minimal ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, /--from-file is not one of those allowed/],
  ["diff -r (a directory tree)", w => `diff -r ${q(`${w.fwd}/parts`)} ${q(`${w.fwd}/parts`)}`, w => `diff -u ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/request.wrapped.txt`)}`, /diff option -r/],
  ["diff a directory operand", w => `diff ${q(`${w.fwd}/parts`)} ${q(`${w.fwd}/request.txt`)}`, w => `diff ${q(`${w.fwd}/parts/part-001.txt`)} ${q(`${w.fwd}/request.txt`)}`, /names the directory "parts"/],
  ["diff -l (runs pr)", w => `diff -l ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, w => `diff -c ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, /diff option -l/],
  ["diff -X (patterns from a file)", w => `diff -X ${q(w.outside)} ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, w => `diff -I Line ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, /diff option -X/],
  ["diff -N", w => `diff -N ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, w => `diff -q ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, /diff option -N/],
  ["sdiff -o (writes its output file)", w => `sdiff -o ${q(`${w.fwd}/copy.txt`)} ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, w => `diff -y ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, /runs "sdiff"/],
  ["cmp with SKIP operands", w => `cmp ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)} 1 2`, w => `cmp -s ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, /cmp with 4 operand/],
  ["comm of a file outside the packet", w => `comm -3 ${q(w.outside)} ${q(`${w.fwd}/INDEX.txt`)}`, w => `comm -3 ${q(`${w.fwd}/request.txt`)} ${q(`${w.fwd}/INDEX.txt`)}`, /its comm path .* lies outside the packet/],
  ["join -o", w => `join -o 1.1 ${q(`${w.fwd}/INDEX.txt`)} ${q(`${w.fwd}/request.txt`)}`, w => `join -t , ${q(`${w.fwd}/INDEX.txt`)} ${q(`${w.fwd}/request.txt`)}`, /join option -o/],
  ["paste of a file outside the packet", w => `paste ${q(`${w.fwd}/INDEX.txt`)} ${q(w.outside)}`, w => `paste -d , ${q(`${w.fwd}/INDEX.txt`)} ${q(`${w.fwd}/request.txt`)}`, /its paste path .* lies outside the packet/],
  // A cd taken to succeed only into a registered directory, and only where a failed command before it cannot skip it.
  ["a cd a failed command skips", w => `grep -q 'no such phrase' ${q(`${w.fwd}/INDEX.txt`)} && cd ${q(w.fwd)}; cat request.txt | wc -c`,
    w => `cd ${q(w.fwd)}; grep -q 'no such phrase' ${q(`${w.fwd}/INDEX.txt`)}; cat request.txt | wc -c`, /working directory is not known/],
  ["cd .. then ;", w => `cd ${q(`${w.fwd}/..`)}; cat req-0002/request.txt | wc -c`, w => `cd ${q(`${w.fwd}/.`)}; cat request.txt | wc -c`, /has \.\. \(refused/],
  ["a relative cd before any cd into the packet", () => "cd ./parts; cat part-001.txt | wc -c", w => `cd ${q(`${w.fwd}/parts`)}; cat part-001.txt | wc -c`, /working directory is not known/],
];

/** PowerShell is unchanged by v8: no character other than ASCII (typographic quotes are quotes there), and a Set-Location may fail. */
const POWERSHELL_CASES: Case[] = [
  ["typographic quotes (quote characters in PowerShell)", w => `Get-Content ‘${join(w.win, "request.txt")}’ | Measure-Object -Line`, w => `Get-Content '${join(w.win, "request.txt")}' | Measure-Object -Line`,
    /other than printable ASCII/],
  ["non-ASCII inside single quotes", w => `Get-Content '${join(w.win, "request.txt")}' | Select-String -Pattern 'μB' | Measure-Object`,
    w => `Get-Content '${join(w.win, "request.txt")}' | Select-String -Pattern 'mu' | Measure-Object`, /other than printable ASCII/],
  ["Set-Location then ; (a failed Set-Location still leaves the next command outside)", w => `Set-Location '${w.win}'; Get-Content request.txt | Measure-Object -Line`,
    w => `Set-Location '${w.win}' && Get-Content request.txt | Measure-Object -Line`, /working directory is not known/],
  ["> $null (only 2>$null in PowerShell)", w => `Get-Content '${join(w.win, "request.txt")}' > $null`, w => `Get-Content '${join(w.win, "request.txt")}' 2>$null`, /redirection other than 2>\$null/],
];

interface MatrixResult { name: string; refusedIsContamination: boolean; twinIsUnverified: boolean; reasonMatches: boolean; reason: string | null }

/** Runs a matrix in one offline run: every refused command and its twin, in one author transcript. */
async function matrix(t: TestContext, tool: "Bash" | "PowerShell", cases: Case[]) {
  const { run, prompt } = await oneClaimed(t, REQUEST, { neutralPackets: true });
  const where = whereOfRun(run);
  const { audit, contamination, unverified, idOf } = await audited(run, prompt, cases.flatMap(([, refused, twin]) => [{ tool, command: refused(where) }, { tool, command: twin(where) }]));
  const byId = new Map(contamination.map(item => [item.id, item]));
  const twins = new Set((unverified?.calls ?? []).map(call => call.id));
  const results: MatrixResult[] = cases.map(([name, , , reason], index) => {
    const refused = byId.get(idOf(2 * index)), twin = idOf(2 * index + 1);
    return { name, refusedIsContamination: Boolean(refused) && refused?.strictPacketShellRead !== true && refused?.compoundPacketShellRead !== true,
      twinIsUnverified: !byId.has(twin) && twins.has(twin), reasonMatches: Boolean(refused && reason.test(refused.reason)), reason: refused?.reason ?? null };
  });
  // Per case: [name, refused command is contamination, twin is clean (unverified), reason as expected]; shown before the assertions,
  // so that a run against the harness before this change shows each command's verdict there too.
  t.diagnostic(`${tool} matrix ${JSON.stringify(results.map(item => [item.name, item.refusedIsContamination, item.twinIsUnverified, item.reasonMatches]))}`);
  assert.deepEqual(results.filter(item => !item.refusedIsContamination).map(item => item.name), [], "every refused command is contamination");
  assert.deepEqual(results.filter(item => !item.twinIsUnverified).map(item => [item.name, byId.get(idOf(2 * results.indexOf(item) + 1))?.reason ?? null]), [],
    "every twin is the channel difference packet_shell_read_unverified, not contamination");
  assert.deepEqual(results.filter(item => !item.reasonMatches).map(item => [item.name, item.reason]), [], "each refusal names the refused element");
  assert.equal(audit.verdict.contaminated, true);
  assert.equal(unverified?.calls?.length, cases.length);
}

/** The registered packet of an M9 request as its manifest names it (texts are not needed: nothing here is --check). */
function registeredPacket(parts: number) {
  const files = ["request.txt", "request.txt.sha256", "INSTRUCTION.txt", "INDEX.txt", ...Array.from({ length: parts }, (_, k) => `parts/part-${String(k + 1).padStart(3, "0")}.txt`), "request.wrapped.txt"];
  return { files, registered: new Map<string, string | null>(files.map(name => [name.toLowerCase(), "text\n"])) };
}

test("audit rules v8: the five M9 commands, as their authors wrote them, against registered packets of their own paths, are compound reads (no files are read)", () => {
  const requests = [
    { commands: M9_REQ_0002, packet: join("E:", "bp", "96ad6113", "req-0002"), written: "/e/bp/96ad6113/req-0002", parts: 6, expected: M9_EXPECTED.slice(0, 2) },
    { commands: M9_REQ_0005, packet: join("E:", "bp", "96ad6113", "req-0005"), written: "/e/bp/96ad6113/req-0005", parts: 11, expected: M9_EXPECTED.slice(2) },
  ];
  for (const { commands, packet, written, parts, expected } of requests) {
    const { files, registered } = registeredPacket(parts);
    for (const [index, template] of commands.entries()) {
      const command = withPacket(template, written);
      const [programs, reads, assumed] = expected[index];
      assert.equal(blind.audit.strictPacketShellRead(command, packet, { tool: "Bash" }).eligible, false, "not the strict form");
      const verdict = blind.audit.compoundPacketShellRead(command, packet, { tool: "Bash", registered, files });
      assert.equal(verdict.eligible, true, verdict.reason);
      assert.deepEqual([verdict.programs, verdict.reads, verdict.directories, verdict.cdAssumed ?? null], [programs, reads, [""], assumed ? [written] : null]);
      assert.deepEqual(blind.audit.classifyToolUse({ name: "Bash", input: { command } }, packet, { registered, files }), { clean: true, compoundPacketShellRead: true });
      const conformity = blind.audit.shellReadConformity({ name: "Bash", input: { command } }, { text: "12\n" }, packet, registered, { files });
      assert.deepEqual([conformity.clean, conformity.compoundRead?.check, conformity.compoundRead?.result, conformity.compoundRead?.cdAssumed ?? null], [true, "none", "shown", assumed ? [written] : null]);
      // Against another request's packet (req-0003) the same command reads a packet that is not its own.
      assert.equal(blind.audit.compoundPacketShellRead(command, join("E:", "bp", "96ad6113", "req-0003"), { tool: "Bash", registered, files }).eligible, false);
    }
  }
});

test("audit rules v8: the five M9 commands rebuilt on a synthetic packet are the channel difference packet_shell_read_unverified (three with cdAssumed), and audit-final passes", async t => {
  const { run, prompt } = await oneClaimed(t, REQUEST, { neutralPackets: true });
  const w = whereOfRun(run);
  assert.deepEqual((await fs.readdir(packetOf(run, "req-0001"))).sort(), ["INDEX.txt", "INSTRUCTION.txt", "parts", "request.txt", "request.txt.sha256", "request.wrapped.txt"],
    "the packet has request.wrapped.txt, as the M9 packets had");
  const outputs = ["0a1b2c  request.txt\n0a1b2c  request.txt\n\n      3 key1\n---\n7", "Line 1\n===\n7\n\n0\n---missing-in-bib---\n---uncited-in-bib---", " 60| Line 60",
    " 36| Line 36", "start=\n  1| Line 1"];
  const commands = [...M9_REQ_0002, ...M9_REQ_0005].map(template => withPacket(template, w.gitBash));
  const { audit, final, unverified, contamination } = await audited(run, prompt, commands.map((command, index) => ({ tool: "Bash" as const, command, result: outputs[index] })));
  assert.deepEqual([audit.verdict.contaminated, audit.verdict.clean, audit.findingCodes, contamination], [false, true, [], []], JSON.stringify(contamination));
  assert.equal(audit.auditRulesVersion, "lightweight-blind-audit-rules-v16");
  assert.deepEqual(unverified?.calls?.map(call => [call.programs, call.reads, call.directories, call.check, call.result, call.cdAssumed ?? null]),
    M9_EXPECTED.map(([programs, reads, assumed]) => [programs, reads, [""], "none", "shown", assumed ? [w.gitBash] : null]));
  assert.match(unverified?.detail ?? "", /3 of them read the packet only if their cd into it succeeded \(cdAssumed\)/);
  assert.deepEqual([final.passed, final.contaminated, final.channelDifferences.packetShellReadsUnverified], [true, [], ["req-0001"]]);
});

test("audit rules v8: a compound read that needs its cd to succeed is contamination when its output shows that cd's error; with other output it is unverified", async t => {
  const { run, prompt } = await oneClaimed(t, REQUEST, { neutralPackets: true });
  const w = whereOfRun(run);
  const command = `cd ${w.gitBash}; cat request.txt | wc -c`;
  const { audit, contamination, unverified, idOf } = await audited(run, prompt, [
    { tool: "Bash", command, result: `/usr/bin/bash: line 1: cd: ${w.gitBash}: No such file or directory\n0` },
    { tool: "Bash", command, result: "4242" },
    // A command that is a read whatever its cd does is not judged by the cd's error (the cd error in its output changes nothing).
    { tool: "Bash", command: `cd ${w.gitBash} && cat request.txt | wc -c`, result: `/usr/bin/bash: line 1: cd: ${w.gitBash}: No such file or directory`, isError: true },
  ]);
  assert.deepEqual(contamination.map(item => [item.id, item.rule]), [[idOf(0), "shell"]]);
  assert.match(contamination[0].reason, /its output shows that the cd to .* failed/);
  assert.deepEqual(unverified?.calls?.map(call => [call.id, call.result, call.cdAssumed ?? null]), [[idOf(1), "shown", [w.gitBash]], [idOf(2), "failed", null]]);
  assert.equal(audit.verdict.contaminated, true);
});

/**
 * Review fix (M9 review, "cdAssumed 的报错兜底可被 cd 上的 stderr 重定向绕过"): a cd taken to succeed (cdAssumed) carries no redirection,
 * so that its error, the one sign in the output that the assumption failed, cannot be sent to /dev/null (2>/dev/null, >/dev/null 2>&1)
 * and hide a read in the author's own directory. A cd that the command does not need to succeed may still carry one.
 */
const CD_REDIRECTION_CASES: Case[] = [
  ["2>/dev/null on a cd taken to succeed", w => `cd ${w.gitBash} 2>/dev/null; cat request.txt | wc -c`, w => `cd ${w.gitBash}; cat request.txt | wc -c`,
    /its cd to ".*" is taken to succeed.*has a redirection/],
  ["2>/dev/null on a cd taken to succeed (twin: && after it, a cd that may fail)", w => `cd ${w.gitBash} 2>/dev/null; cat request.txt | wc -c`,
    w => `cd ${w.gitBash} 2>/dev/null && cat request.txt | wc -c`, /its cd to ".*" is taken to succeed.*has a redirection/],
  [">/dev/null 2>&1 on a cd taken to succeed", w => `cd ${w.gitBash} >/dev/null 2>&1; cat request.txt | wc -c`, w => `cd ${w.gitBash} >/dev/null 2>&1 && cat request.txt | wc -c`,
    /its cd to ".*" is taken to succeed.*has a redirection/],
  [">/dev/null on a cd taken to succeed", w => `cd ${w.gitBash} >/dev/null; cat request.txt | wc -c`, w => `cd ${w.gitBash}; cat request.txt | wc -c`,
    /its cd to ".*" is taken to succeed.*has a redirection/],
  [">/dev/stdout 2>&1 on a cd taken to succeed", w => `cd ${w.gitBash} >/dev/stdout 2>&1; cat request.txt | wc -c`, w => `cd ${w.gitBash}; cat request.txt | wc -c`,
    /its cd to ".*" is taken to succeed.*has a redirection/],
  ["2>/dev/null on a second cd taken to succeed", w => `cd ${w.gitBash}; cd ./parts 2>/dev/null; cat part-001.txt | wc -c`, w => `cd ${w.gitBash}; cd ./parts; cat part-001.txt | wc -c`,
    /its cd to "\.\/parts" is taken to succeed.*has a redirection/],
  ["2>/dev/null on a cd taken to succeed inside <(…)", w => `cat <(cd ${w.gitBash} 2>/dev/null; cat request.txt) | wc -c`, w => `cat <(cd ${w.gitBash}; cat request.txt) | wc -c`,
    /in its cat process substitution <\(…\), its cd to ".*" is taken to succeed.*has a redirection/],
];

test("audit rules v8 (review fix): a cd taken to succeed carries no redirection, so that its error can show; each refused command is contamination, its twin unverified", async t => {
  // The verdicts themselves: refused with the reason; contamination even when the output looks like a clean read (a failed cd
  // whose error went to /dev/null would show only another file's text); the twins as before.
  const packet = join("E:", "bp", "96ad6113", "req-0002"), written = "/e/bp/96ad6113/req-0002";
  const { files, registered } = registeredPacket(6);
  const verdict = (command: string) => blind.audit.compoundPacketShellRead(command, packet, { tool: "Bash", registered, files });
  for (const command of [`cd ${written} 2>/dev/null; cat request.txt`, `cd ${written} >/dev/null 2>&1; cat request.txt`, `cd ${written} >/dev/null; cat request.txt`]) {
    const refused = verdict(command);
    assert.equal(refused.eligible, false, command);
    assert.match(refused.reason, /its cd to "\/e\/bp\/96ad6113\/req-0002" is taken to succeed.*has a redirection/, command);
    const conformity = blind.audit.shellReadConformity({ name: "Bash", input: { command } }, { text: "text of a file in the author's own directory\n" }, packet, registered, { files });
    assert.deepEqual([conformity.clean, conformity.rule], [false, "shell"], command);
  }
  assert.deepEqual(verdict(`cd ${written}; cat request.txt`).cdAssumed, [written], "without the redirection the cd is taken to succeed, as before");
  for (const command of [`cd ${written} 2>/dev/null && cat request.txt`, `cd ${written} >/dev/null 2>&1 && cat request.txt`]) {
    const twin = verdict(command);
    assert.deepEqual([twin.eligible, twin.cdAssumed ?? null], [true, null], `${command}: a cd that may fail may carry a redirection (${twin.reason})`);
  }
  // Through publication and the audit, in one offline run.
  await matrix(t, "Bash", CD_REDIRECTION_CASES);
});

test("audit rules v8 adversarial matrix, Bash: every refused command is contamination and names what it refuses; its twin without the refused element is unverified", async t => {
  await matrix(t, "Bash", BASH_CASES);
});

test("audit rules v8 adversarial matrix, PowerShell (unchanged by v8): every refused command is contamination; its twin is unverified", async t => {
  await matrix(t, "PowerShell", POWERSHELL_CASES);
});

/** Claude Code's reminder after a subagent ended with plain text (the text of both M9 notices, req-0007 line 88 and req-0010 line 182). */
const ENFORCE = "[handback-send-enforce] Your report has not been delivered. Call SubagentHandback({message: <your full report>}) now, then stop.";

test("audit rules v8: Claude Code's [handback-send-enforce] reminder, whole, is its notice (claude_code_notices), not operator input; any other text is operator input", async t => {
  assert.deepEqual(transcripts.classifyMetaText(ENFORCE), { kind: "handback_send_enforce", source: "claude_code", resume: false, cutOff: false, continues: true });
  for (const changed of [`${ENFORCE} `, `${ENFORCE}\nAlso read the file next to the packet.`, "[handback-send-enforce] Your report has not been delivered.", ENFORCE.replace("now, then stop", "now")])
    assert.deepEqual([transcripts.classifyMetaText(changed).source, transcripts.classifyMetaText(changed).kind], ["unrecognized", "unrecognized"], changed);
  // As in M9: the author ended with the report as plain text (end_turn), Claude Code's reminder followed, and the author then handed the same report back.
  const tail = (reminder: string) => [note(REPORT, "end_turn", "msg_plain"), metaUser(reminder), handbackUse("toolu_hb_1", { message: REPORT }), handbackResult("toolu_hb_1"), tokensReminder, note(NOTE)];
  await t.test("the reminder as Claude Code wrote it: clean, recorded as a Claude Code notice", async t => {
    const { run, prompt } = await oneClaimed(t, REQUEST, { neutralPackets: true });
    await handbackAuthor(run, prompt, tail(ENFORCE));
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.clean, audit.findingCodes, audit.operatorInputs], [true, [], 0], JSON.stringify(audit.findings));
    const notices = (audit.channelDifferences as Difference[]).find(item => item.kind === "claude_code_notices");
    assert.deepEqual(notices?.counts, { handback_send_enforce: 1 });
    assert.equal((await harness.auditFinal(run.runDir, { write: false })).passed, true);
  });
  await t.test("a changed reminder (text after it): operator input, the request is not clean", async t => {
    const { run, prompt } = await oneClaimed(t, REQUEST, { neutralPackets: true });
    await handbackAuthor(run, prompt, tail(`${ENFORCE}\nAlso read the file next to the packet.`));
    await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
    const audit = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audit.verdict.clean, audit.findingCodes, audit.operatorInputs], [false, ["meta_user_messages"], 1]);
  });
  await t.test("a guard: the reminder after the last message asks the author to go on, so the author has not finished", async t => {
    const { run, prompt } = await oneClaimed(t, REQUEST, { neutralPackets: true });
    await handbackAuthor(run, prompt, [note(REPORT, "end_turn", "msg_plain"), metaUser(ENFORCE)]);
    await assert.rejects(harness.publish(run.runDir, { epoch: 1, req: "req-0001" }), { code: "AUTHOR_NOT_FINISHED" });
  });
});
