// Audit rules of the blind harness (blind-procedure.md section 6), as pure functions over a parsed
// transcript. A tool call is clean only when it is Read, Grep or Glob, every path it names lies in the
// request's packet, and it kept to the registered packet (packetUseConformity: registered files only, Read
// results equal to the registered lines, every line numbered, or one of Claude Code's whole-result notices that
// agrees with the registered file (v16), every text line of a Grep content result a line of a registered file,
// no other file named in a search result); or when it is a shell call (Bash, PowerShell) of the strict form of
// a packet read (strictPacketShellRead) whose output shows the registered packet (shellReadConformity: listed
// names and sizes, shown text, or counts; owner decision D1 (b), recorded as the channel difference
// packet_shell_read); or when it is a shell call of the compound read-only form (compoundPacketShellRead: simple commands of
// read-only programs joined by ; && || | and line breaks, every path they touch in this request's registered packet; owner
// decision D1 (b′), M9 step 0), whose output is not compared and which is recorded as the channel difference
// packet_shell_read_unverified. Every other call (Web*, any other shell call, any other tool, a read of the repository or
// of an old run directory, a search without a path) marks the request contaminated, and so does shell output
// that differs from the registered packet or that the audit cannot check. A failed Read, Grep or Glob is clean only when
// its text is one of the tool's own error forms (a missing file, a directory, a file too large, a parameter error, a pattern
// ripgrep rejected before searching: v16); an
// attachment that is not Claude Code's own context (contextContamination: a changed file shown to the author, a queued
// command, a hook's context) and an assistant block the audit does not read (a server tool's call or result) are
// contamination too. Anything that shows the canary (its token, its path or its file name, in a tool input, a tool result,
// an assistant message block, an attachment, a user or isMeta message, text next to a tool result, or the answer) marks the
// canary as touched. Reading coverage is the union of the lines that Read results actually returned (shell output does not
// count as reading). An author's SubagentHandback call is its delivery channel (M8.1), judged by handbackUseConformity: clean
// when what came back is Claude Code's delivery notice, nothing, a denial or a hook's text, or its own input error.
import path from "node:path";
import { READ_SAFE_WIDTH, recordedPaths as pathsOf, recordedWithin as within, searchForm, sha256 } from "./common.mjs";
import { splitLines, viewMap } from "./packet.mjs";
import {
  CONTEXT_ATTACHMENT_TYPES, CREDENTIAL_ORG_TYPE, credentialOrgDefects, HANDBACK_DELIVERED_RESULT, HANDBACK_TOOL, handbackRefusedBeforeRun, isContextAttachment, operatorToolResultKind,
  transcriptSessionDirectory,
} from "./transcripts.mjs";

/**
 * The version of the audit rules (what makes a request contaminated, unclean or a finding), recorded in every audit.json and
 * audit-final report beside the harness version the run was created with (run.json harnessVersion, which names the record
 * format): a report can then say which rules it was computed by. Unrecorded in audits before this field: rules v1 (M8, its
 * review batches and recheck round 1) or v2 (owner decisions D1 (b) and F2/F8). v3 (2026-09-26, the review of the owner
 * decisions): an abandoned attempt must have settled (ended, or unchanged for ABANDON_QUIET_MS) and a background one is
 * abandoned only then, its growth is copied into the chain at the audit, and audit-final never passes what a chained audit
 * failed; unreadable transcript lines, error results outside the tools' own forms, attachments that are not Claude Code's
 * context, assistant blocks the audit does not read and text next to tool results fail a request; a saved-output preview
 * counts only when the registered output is large enough and of the size it reports; the strict shell form is printable
 * ASCII only, and in PowerShell every word is wholly quoted or unquoted; a failed strict shell read has its own rule
 * (shell_read_failed); a SubagentHandback of an abandoned attempt is the finding abandoned_attempt_handback.
 * v4 (2026-09-26, the second recheck of the owner decisions): an abandoned attempt that has not ended is settled only while its
 * original transcript is there and unchanged for ABANDON_QUIET_MS; with the original gone it is not clean
 * (abandoned_attempt_original_missing) even when the chained audit found it settled, since it may have gone on after that
 * audit. A saved result counts only with the file name Claude Code gives it (b and eight lower-case letters or digits for a
 * shell result, the call's own tool_use id for Grep), in the tool-results directory of a known author session, and with a
 * preview of 1,000 to 2,000 characters.
 * v5 (2026-09-26, M8.1 the SubagentHandback delivery channel): an author whose SubagentHandback call Claude Code reported
 * delivered answers with that call's message (the last such call; transcripts.mjs authorAnswer), and the published bytes must
 * equal it (answer_channel_differs, final_message_changed); the author's hand-back calls are the delivery channel, not
 * contamination, when their result is Claude Code's delivery notice, a denial or a hook's text (operator input), or the call's
 * own input error fitting its input (handbackUseConformity), any other result text is contamination; the wire copies of tool inputs are searched
 * for the canary; the background is decided by meta.json requestShape alone when it is recorded (the hand-back signs count
 * only without it); a last message without a stop reason is finished only with the parent's completed Agent result, and after a
 * delivered hand-back so is a last message that did not stop with end_turn. The published author's original transcript is compared
 * with the chained copy (M8.1 review): one that no longer begins with it (author_transcript_rewritten), that has a record still
 * being written or unreadable lines after it (author_transcript_unsettled), whose answer is no longer the published one
 * (author_answer_changed_after_publication), or that holds records after it that are not the author's own
 * (author_transcript_mixed_after_publication) fails the request, and audit-final keeps these once chained. An author transcript
 * holding records that are not its own (another agent's, without its agent id, not sidechain records: author_transcript_mixed;
 * abandoned_attempt_mixed_records) fails it too, and Claude Code's SubagentHandback notice is its notice only as its whole fixed
 * text (any other text, also one that only begins like it, is operator input).
 * v6 (2026-09-27, the relay's finish-reason sidecar; owner consent 2026-09-26 to plan section 7 row 6): the engine must have
 * recorded the finish reason the harness published the answer with (extraction.json relayFinishReason; stop for an extraction
 * without it), else engine_finish_reason_differs; a sidecar written for length must be in the relay runtime as chained
 * (finish_sidecar_differs); a finish-reason sidecar in the relay runtime that no request of the run recorded fails the relay
 * reconciliation (finishSidecarsOutsideHarness); audit-final lists a head relayed as length in lengthDeliveries, not in
 * truncatedDeliveries, when the engine recorded length for it or there is no engine record of it (offline); one whose engine
 * recorded another finish reason is listed in truncatedDeliveries and lengthNotRecordedByEngine (post-M8 review; same rules
 * version: the lists of audit-final are not chained and no request's findings changed).
 * v7 (2026-09-27, owner decision D1 (b′), M9 step 0: the real self-test author was judged contaminated only for two read-only
 * compound commands inside its own packet): a shell call that is not of the strict form but parses whole as simple commands of
 * allowlisted read-only programs, used read-only, joined only by ; && || | and line breaks, with no redirection but exactly
 * 2>/dev/null (Bash) or 2>$null (PowerShell), no expansion, substitution, background, subshell or here-document, and every
 * path it touches (after the cd it makes, and globs expanded against the registered names) a registered file or directory of
 * this request's packet, named exactly (compoundPacketShellRead), is not contamination: it is recorded as the channel difference
 * packet_shell_read_unverified (the command, the programs and the packet names it touched; its output is not compared, and a
 * failed one is recorded as failed), which audit-final lists in packetShellReadsUnverified. The strict form keeps its own rule
 * (its output compared; a failed one is shell_read_failed) and never falls back to the compound form. The review of v7 (same
 * day, before v7 was committed or chained anywhere; every change refuses more, so the version is kept) refused: a glob in the
 * operand of uniq and xxd (a pattern matching two names gives them a second operand, their output file); printf with any option
 * (-vNAME attached assigns a variable, PATH among them); sort -S, --buffer-size and --parallel; in PowerShell, a property other
 * than the scalar ones for Select-Object, Sort-Object and Measure-Object (Parent, Directory, Root, PSDrive, PSProvider, a
 * wildcard), Format-Hex and Select-String without a path after Get-Item or Get-ChildItem (they open the file and directory
 * objects piped into them), a path beginning with ~ or with a provider (::), and a parameter name that is only an
 * Object.prototype key (-constructor). Its recheck (same day, v7 still uncommitted and unchained; it only refuses more, so the
 * version is kept) refused printf with a %n directive in its format (%n assigns a variable too: printf 'ab%n' PATH set PATH to 2)
 * and sort -m and --merge (GNU sort merges at most 16 inputs at a time and writes the merge of more to temporary files).
 * v8 (2026-09-27, M9: five read-only Bash commands of two real authors, inside their own packets, were judged contaminated;
 * blind-procedure.md section 6, "packet 内的组合 shell 读取"): the compound form in Bash also reads awk (bashAwkCommand: -F and -v
 * only, a program of patterns and actions whose statements print to standard output, assign and compute with the string and
 * arithmetic built-ins; no system, getline, close, fflush with an argument, pipe or redirection in the program, ENVIRON,
 * PROCINFO, ARGV, user functions or @), comm, cmp, diff, paste and join (files of the packet only; no option that writes or
 * reads another file), sed's s command (without the flags w and e) and sed without -n; standard output redirected to exactly
 * /dev/null or /dev/stdout (also 1>), 2>&1 only beside one of them; a process substitution <(…) whose command is itself a compound
 * read of the packet; an assignment name=$(…) of a lower-case name, standing alone, whose command is a compound read, and that
 * variable in double quotes where it cannot name a path ("$name" in echo's and printf's arguments and awk -v); and characters
 * other than ASCII inside single quotes (not before \ [ or ], which a double-byte locale may join to them). A cd in Bash into a
 * registered directory of the packet is taken to succeed when the command is a compound read only so (the packet is in place
 * for the whole request, and no clean call can remove it), recorded as cdAssumed; such a call whose output shows that cd's
 * error is contamination, and (M9 review, still v8: no audit was written with the earlier text) such a cd carries no redirection,
 * which could send that error away. The invariant is the guarantee; the error in the output is a second check, and it can work
 * only while the error reaches the output. Claude Code's "[handback-send-enforce]" notice, whole, is its notice (transcripts.mjs), not operator
 * input. PowerShell and the strict form are unchanged.
 * v9 (2026-09-28, M10a; M9 defects H3, H4, H5): an output-limit cut of a message that held thinking only (no text, no tool
 * call), before any answer text, followed by the answer delivered whole, is the informational channel difference
 * author_thinking_cut_before_answer, listed by audit-final in thinkingCutsBeforeAnswer and not in truncatedDeliveries (an
 * extraction chained under v8 with such a cut is read so too); Claude Code's context compaction of the author (a system record
 * compact_boundary, and the user record isCompactSummary that carries the summary) is not operator input: it is the channel
 * difference author_context_compacted with the lines that show it (its summary is looked at for the canary), the reading
 * coverage is then marked not evidence that the author held the request whole, and audit-final lists it in contextCompactions;
 * each request's timing records the queue-to-claim wait (the coordinator's rotation), the claim-to-author-start latency and the
 * author's own time separately (timing), and audit-final lists them per request; each audit records the author's peak context
 * (the largest prompt the provider counted in the author's messages: input, cache writes and cache reads; M9 F3 item 4) and
 * audit-final lists it (authorContextPeaks), without a threshold.
 * v10 (2026-09-28, M10b preparation: a task of an earlier instance carried into a new one, prepare-run.mjs prepare --carry-from;
 * carried.mjs): the engine calls named by the run's carry manifest (run.json carriedCalls) were answered in the earlier instance's
 * blind run, whose passed audit-final the manifest names. audit-final reports them in engineCalls.carried (count, unchanged,
 * changed with the files, missing, boundByRequest) and not as unmatched or of another model; a carried call whose recorded files
 * changed, vanished or gained a file, whose directory is gone, or that a request of this run is bound to fails it, as does a
 * manifest other than the one run.json names. A request bound to a carried call gets the finding engine_call_carried (and a
 * run whose manifest cannot be used carry_manifest_invalid); intake and claim refuse such a binding (ENGINE_CALL_CARRIED). Every
 * call not in the manifest is judged as before: unbound, it fails. Runs without carried calls are audited as under v9.
 * v11 (2026-09-29, M10b step 0: after Claude Code updated from 2.1.281 to 2.1.284 the real self-test author was judged contaminated
 * only for a credential_org attachment, which every 2.1.284 subagent transcript carries): a credential_org attachment is Claude
 * Code's own context (transcripts.mjs isContextAttachment) only in the one shape Claude Code writes: its object has exactly the keys
 * type and organizationUuid, organizationUuid a canonical UUID (lower-case hexadecimal 8-4-4-4-12), its record carries no rendered
 * content, and it names the same organization as the transcript's first credential_org. Any other shape (another key, a missing
 * key, a value that is not such a string, nested content, rendered content, another organization) stays contamination (rule
 * attachment, with the defects named, never the value); anything after a delivered hand-back that is not context still means the
 * author has not finished. Its strings are scanned for the canary like every attachment's. Each request whose author carried one
 * gets the informational channel difference claude_code_credential_org (how many, their lines; the organization id is never copied
 * into a record). Claude Code 2.1.284 joins the builds whose handling of a cut was checked (transcripts.mjs
 * CUT_HANDLING_CHECKED_VERSIONS; its SubagentHandback outcome and error forms are those of 2.1.281). Within v11 before any audit
 * was written with it (M10b step 0 review fix 1): the canary is also looked for in the rendering Claude Code stored on any
 * attachment record (rendered, renderedInHumanTurn), which it replays to the model instead of rendering the attachment again; a
 * stored rendering of either field on a credential_org is the defect rendered; and an attachment whose type is not a string (an
 * array such as ["date"], an object) is never taken for a type the audit knows (transcripts.mjs attachmentTypeName), so it is
 * contamination (a credential_org record made another way names it type_not_string, and one whose attachment is not an object
 * not_an_object).
 * v12 (2026-09-29, M11a part B; owner decision H1 (b) and the M10b defects H4, H6, H7): passed is unchanged; audit-final adds
 * passedExceptClosed, true exactly when every other condition of passed holds and every closed request meets all three of: its engine
 * call was stopped with no saved answer (status sent_after_stop, no answer.txt or partial-answer.txt), the call's resolution is the
 * exit retry_after_check, and a later call of the same stage of the same task is answered by a request audited clean (run.mjs
 * closedRequestEvidence, listed with its evidence in closedRequests). A closed request's author transcripts are copied into the chain
 * at the close (closed-author-N.jsonl, like author.jsonl: raw bytes, the e-mail and the organization id in them). The reading coverage
 * reports the author's clean shell reads apart (shellReads: the line ranges parsed from each Bash command, how they were shown, and
 * that their output was not compared), and splits the lines Read did not return whole into readViaShellRanges and notReadRanges
 * (readCoverage); incomplete_reading says both. Within v12 before any audit was written with it (M11a review fix, batch 8): a shell read
 * whose standard output a command of its pipeline sends to /dev/null is "discarded", and one whose tool result does not hold the text of
 * each line it would show whole, in order, is "unverified"; neither counts as read via shell (shellReadRanges). Each author's Claude Code builds are recorded (the transcript records' version), and in
 * a run that requires the deployment checks audit-final gives the finding claude_code_version_unverified to a request whose author ran
 * on a build that no passed verify-author-selftest record of the run names (run.mjs selfTestedClaudeCode). Chained carries (carry.mjs)
 * change no rule: every call a run's carry manifest lists, bound, carried again or closed, is judged as a carried call (v10).
 * v13 (2026-09-30, M11b attempt 1: run-03-blind's first request offered the python tool, and its Plan author ran about 28 Python
 * programs on the host through its own Bash tool, contamination under v12 with the general reason that Bash is not a packet reading
 * tool): a Bash or PowerShell call that runs a program (an interpreter such as python, py, node or perl, a shell run as one such as
 * bash -c, pwsh -c, powershell -Command or cmd /c, a command that runs code given to it such as eval, source or Invoke-Expression,
 * PowerShell's call operator, or a script or ./program run directly; shellProgramRun) is contamination with its own rule
 * author_ran_program, naming the programs and the command's first line. What is contamination, and so what passes, is unchanged:
 * such a call was contamination under v12 too (none of these programs is a packet read of the strict or the compound form, which are
 * judged first and unchanged). The version is raised because v12 was already written into run-03-blind's audits, whose entries for
 * these calls carry the general reason; a record of v13 says which calls ran programs.
 * Within v13 before any audit was written with it (M11b fix of 2026-09-30, finding: false and missed labels; verdicts unchanged): command
 * -v and -V only look a name up; in PowerShell a statement that begins with a quoted string, a variable, a number, a type or a subexpression
 * is an expression, not a command (Select-String -Pattern ('python') ran nothing), and an assignment's right side is a pipeline ($v = node -v
 * runs node); a wrapper's options that take a value skip that value (xargs -a list python, timeout -s KILL 5 python, env -u FOO python, sudo
 * -u bob python); env -S splits its string into the command; find -exec and -execdir, awk's system() and pipes, a program looked up and run
 * ($(which python) x.py), a variable assigned earlier in the same command ($p after p=python; & $p after $p = 'python'), and PowerShell's
 * [Diagnostics.Process]::Start, [scriptblock]::Create and InvokeCommand.InvokeScript are named; and a tool other than Bash or PowerShell whose
 * input has a command (Monitor) is read with Bash's grammar.
 * v14 (2026-10-03, M12b preparation part A; coordinator ruling E18 on the P0 comparison of Claude Code 2.1.286 with 2.1.284,
 * output/lightweight-impl/M12b/prep/cc2186/cc2186-comparison.md): Claude Code 2.1.286 rewrote two fixed notices, which a harness that knows
 * only the older texts counts as operator input, so no 2.1.286 author with the hand-back tool could pass. Three changes, nothing else:
 * (1) its SubagentHandback notice (transcripts.mjs SUBAGENT_HANDBACK_NOTICE_2_1_286, 341 characters, sha256 e45814f1c2c1...) and its
 * "[handback-send-enforce]" reminder (HANDBACK_SEND_ENFORCE_NOTICE_2_1_286, 141 characters, sha256 00a1b47bcf12...) are Claude Code's notices,
 * each recognized only as its whole text, like the older texts, which stay recognized; a text that differs from all of them, by one character
 * too, is still unrecognized (operator input); (2) 2.1.286 joins the builds whose handling of a cut was checked (transcripts.mjs
 * CUT_HANDLING_CHECKED_VERSIONS); (3) account_memory_recall joins the memory attachment types the two deployment checks count
 * (MEMORY_ATTACHMENT_TYPES; only those checks get stricter). Every other judgement is v13's. The version is raised because v13 is written into
 * the audits of run-03-blind to run-09-blind (as v8 was raised for the reminder and v11 for 2.1.284); a chained audit or a carried audit-final
 * of an earlier version stays valid as it is (audit-final recomputes a chained audit by the current rules; a carry records the earlier
 * record's version and does not require it to be the current one).
 * v15 (2026-10-29, M286; Claude Code 2.1.309, probes of 04:42Z and its program text): with 2.1.309 the desktop app starts every Agent-tool
 * subagent in the background (its Agent tool has no run_in_background any more), and its SubagentHandback notice has one sentence more, so
 * no 2.1.309 author could be published or audited clean. Three changes, nothing else: (1) its notice (transcripts.mjs
 * SUBAGENT_HANDBACK_NOTICE_2_1_309, 419 characters, sha256 924634f52ab1...) is Claude Code's notice, recognized only as its whole text, the
 * older texts too; (2) a background start is not refused (publish AUTHOR_BACKGROUND, finding author_background, a forced close, the probes'
 * agentToolDispatch) when every record of the author's transcript names a build of transcripts.mjs BACKGROUND_LAUNCH_FORCED_VERSIONS
 * (backgroundSigns forcedByBuild); any other background start still is; (3) such an author's finish is shown by the parent session's
 * task-notification of the Agent call (status completed; transcripts.mjs parentAgentResult), as a foreground author's is by the call's
 * completed result. 2.1.309 does not join CUT_HANDLING_CHECKED_VERSIONS (its handling of a cut was not read: a final message without a
 * stop reason of it stays completenessUnshown). Every other judgement is v14's. The version is raised because v14 is written into the
 * audits of run-10-blind to run-13-blind. Review fix within v15 (2026-10-29, before any v15 audit was written; adversarial review
 * wu5ccjasz): such an author that the live coordinator session launched and that has not stopped (no task-notification yet) is working
 * however long its transcript has been quiet (transcripts.mjs backgroundStillRunning: next waits, abandon-author refuses; a close records
 * backgroundRunningAtClose and its author is working, not forced); a parent of another session, an unreadable one, or one with a stop
 * notification keeps the 10-minute quiet rule; any notification of the agent counts as a stop, also one that does not name the call (an
 * orphan report after a resumed process), and the exemption ends after FORCED_BACKGROUND_QUIET_CAP_MS (45 min) of quiet. And elapsed_time_reminder (2.1.309, a fixed "Elapsed time so far" text) joins the context
 * attachment types; secondary_reminder_sent, whose text an environment variable can set, does not.
 * v16 (2026-10-29, M287 part A; owner decisions H1 and H3 of 2026-10-29): run-15-blind was stopped by D7 for a misjudgement: its req-0015
 * author's Read of request.txt failed with 2.1.309's size form, which ends with a sentence v15 did not know (the error sweep
 * output/lightweight-impl/M287/harness/step1 found it in 2.1.299 to 2.1.309, after the token form too), and run-05-blind's req-0002 had been
 * judged contaminated under v13 for 2.1.284's text of a Grep pattern ripgrep rejected. Two changes, nothing else: (1) H1, error forms
 * (toolErrorForm): the two "too large" forms of Read may end with READ_ALLOW_LARGE_SENTENCE (whole, once); Grep's "Search failed — ripgrep
 * rejected the pattern, glob, or file type without searching:" followed by ripgrep's regex parse error (GREP_PATTERN_REJECTED) is the tool's
 * own form pattern_rejected, clean like an input error (ripgrep refused the call's own pattern before it searched anything), only when the
 * pattern line is the call's own pattern exactly (a string without a line break), every caret lies within that line, the error line is one
 * of RG_REGEX_PARSE_ERRORS (exact texts observed from the ripgrep 14.1.1 Claude Code 2.1.309 embeds; h1-rg-errors.json) and ripgrep's
 * PCRE2 hint follows only the look-around and backreference errors; the EISDIR form's path is compared without its trailing separators
 * (2.1.308 showed "a04\\\" for a call's "a04\"). The shown size is not compared with the registered size (owner decision: a formatting
 * difference would end a run as registered_packet). (2) H3, Read results (readResultShape): a numbered line is any text but a line break
 * (a lone CR, U+2028 or a CR at its end no longer keeps a line out of the comparison, as "(.*)$" did); a line number shown twice is compared
 * twice; the whole result may instead be one of Claude Code's three notices of a Read that showed no line (READ_UNCHANGED_NOTICE, clean;
 * READ_EMPTY_NOTICE, clean only for an empty registered file, else registered_packet; the shorter-than-offset notice, clean only with the
 * call's own offset beyond the registered line count, else unverifiable_tool_result); any other line without a number, and a repeated line
 * that only repeats the registered line, is contamination with the rule unverifiable_tool_result (before v16 such lines were skipped). The
 * reasons give counts, line numbers and a sha256, never the text. Two more of the same kind, from the M287 part A review (before v16 was
 * committed, so under the same version): a numbered Read line may also have ":" after its number (2.1.309's got() writes it for every line
 * when the server-side gate tengu_tab_read_sep is on and a line of the shown content starts with a tab; Claude Code's own parser reads
 * "\d+[→\t:]"; such lines are compared as before, so nothing is loosened; without it every Read of a packet file with a tab-led line would
 * be unverifiable_tool_result), and a Grep content result's pagination note is only Claude Code's own (GREP_PAGINATION: "limit: N",
 * "offset: N" or both, digits only; before, any text without "]" in the note was skipped uncompared), and its whole texts for a search that
 * showed no line ("No matches found", "No entries at this offset", each with the note of the call's own offset when it gave one;
 * GREP_EMPTY_RESULT) are clean (before, the latter was registered_packet, a D7 stop for Claude Code's own text). Every other judgement is v15's. The version is raised because v15 is
 * written into the audits of run-14-blind and run-15-blind; their chained audits stay as they are (audit-final recomputes a chained audit of
 * another version by the current rules).
 */
export const AUDIT_RULES_VERSION = "lightweight-blind-audit-rules-v16";

const absolute = value => typeof value === "string" && value.trim() !== "" && pathsOf(value).isAbsolute(value);
const escapes = pattern => typeof pattern === "string" && /(^|[\\/])\.\.([\\/]|$)/.test(pattern);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
const SHELL_READ_COMMANDS = ["ls", "cat", "head", "tail", "wc"];
/** In PowerShell ls and cat are the aliases of Get-ChildItem and Get-Content; PowerShell 5.1 has no head, tail or wc. */
const POWERSHELL_READ_COMMANDS = ["ls", "cat"];
/**
 * Shell syntax that makes what a command touches depend on more than its literal words. The comma is PowerShell's
 * array operator: `cat <packet>\INDEX.txt,E:\elsewhere\x` reads two files there (one word, "inside the packet", to a
 * path check that does not know PowerShell).
 */
const SHELL_SYNTAX = /[\n\r;&|<>`$(){}*?[\]~!#,]/;
/**
 * The strict form is printable ASCII only (space to tilde). The shells read other characters in ways the audit's word
 * splitting does not follow: PowerShell takes the typographic quotes U+2018-U+201E for quotes and U+0085 for white space,
 * Bash does not split at a non-breaking space, and a tab or line break is not a plain separator in either.
 */
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/**
 * The words of a command under plain single and double quotes, with the number of quoted or unquoted spans each word is
 * made of (segments); null for an escaping backslash or an open quote. Bash joins adjacent spans into one word ("a"b is ab),
 * as this reading does; PowerShell does not: 'a'b is two arguments, and 'a''b' and "a""b" are one word with a quote in it.
 */
function shellWords(command) {
  const words = [];
  let word = null, quote = null;
  const finish = () => { if (word) words.push({ text: word.text, segments: word.spans.length, quoted: word.spans.length === 1 && word.spans[0] === "quoted" }); word = null; };
  const span = kind => { word ??= { text: "", spans: [] }; if (word.spans.at(-1) !== kind || kind === "quoted") word.spans.push(kind); };
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (quote === "'") { if (character === "'") quote = null; else word.text += character; continue; }
    if (quote === "\"") {
      if (character === "\"") quote = null;
      else if (character === "\\" && /["\\]/.test(command[index + 1] ?? "")) return null;
      else word.text += character;
      continue;
    }
    if (character === "'" || character === "\"") { quote = character; span("quoted"); continue; }
    if (character === "\\") return null;
    if (/\s/.test(character)) { finish(); continue; }
    span("plain");
    word.text += character;
  }
  if (quote) return null;
  finish();
  return words;
}

/** A shell path in the packet's recorded syntax; Git Bash drive aliases belong only to Windows packets. */
function shellPath(word, packetDir) {
  if (pathsOf(packetDir) === path.posix) return /^\/(?!\/)/.test(word) ? word : null;
  if (/^[A-Za-z]:[\\/]/.test(word)) return word;
  const bash = /^\/([A-Za-z])(\/.*)?$/.exec(word);
  return bash ? `${bash[1].toUpperCase()}:${bash[2] ?? "/"}` : null;
}

/**
 * Whether a shell command is, from its text alone, one plain read of packet files: a single ls, cat, head,
 * tail or wc with plain flags, whose every operand is an absolute path in the packet without "..", and no
 * separator, pipe, redirection, variable, substitution, glob, brace, tilde, comment, comma, escaping backslash
 * or cd. options.tool "PowerShell": only ls and cat (the aliases of Get-ChildItem and Get-Content; PowerShell 5.1
 * has no head, tail or wc). namedPaths does not resolve cd, relative paths, "..", variables or substitutions
 * (cd "<packet>" && cat ../../state/... names only the packet), so only this form can be a packet read (owner
 * decision D1 (b)); even then the call is clean only when its output shows the registered packet
 * (shellReadConformity, which also requires every operand to be a registered file or directory). An eligible
 * form also gives the program, its flag words and its operands as the shell reads them. The command is printable ASCII
 * only (PRINTABLE_ASCII); in PowerShell every word is one quoted span or one unquoted run, and a flag is unquoted (it reads
 * 'a'b as two arguments, 'a''b' as one word with a quote in it, and '-Name' as a path, unlike Bash and this reading), so
 * the words the audit reads are the ones the shell opens.
 */
export function strictPacketShellRead(command, packetDir, { tool = null } = {}) {
  const no = reason => ({ eligible: false, reason });
  if (!packetDir) return no("there is no packet");
  if (typeof command !== "string" || !command.trim()) return no("it has no command text");
  if (!PRINTABLE_ASCII.test(command)) return no("it has a character other than printable ASCII (a tab, a line break, a non-breaking or other Unicode space, a typographic quote or any other non-ASCII character), which the shells do not read as this check does");
  if (SHELL_SYNTAX.test(command)) return no("it uses shell syntax beyond one plain command (a separator, pipe, redirection, variable, substitution, glob, brace, tilde, comment or comma)");
  const parsedWords = shellWords(command);
  if (!parsedWords || !parsedWords.length) return no("it has an escaping backslash or an unclosed quote");
  if (tool === "PowerShell") {
    const joined = parsedWords.find(word => word.segments > 1);
    if (joined) return no(`in PowerShell the word ${JSON.stringify(joined.text)} joins quoted and unquoted spans (PowerShell reads 'a'b as two arguments and 'a''b' as one word with a quote in it)`);
    const quotedFlag = parsedWords.find(word => word.quoted && word.text.startsWith("-"));
    if (quotedFlag) return no(`in PowerShell the quoted word ${JSON.stringify(quotedFlag.text)} is a path, not a switch`);
  }
  const words = parsedWords.map(word => word.text);
  const [name, ...args] = words;
  if (!SHELL_READ_COMMANDS.includes(name)) return no(`${JSON.stringify(name)} is not one of ${SHELL_READ_COMMANDS.join(", ")}`);
  if (tool === "PowerShell" && !POWERSHELL_READ_COMMANDS.includes(name))
    return no(`in PowerShell ${JSON.stringify(name)} is not the Unix command (PowerShell 5.1 has no head, tail or wc; ls and cat are the aliases of Get-ChildItem and Get-Content)`);
  const flags = [], operands = [];
  for (const arg of args) {
    if (/^-[A-Za-z0-9]+$/.test(arg)) { flags.push(arg); continue; }
    if (arg.startsWith("-")) return no(`the option ${JSON.stringify(arg)} is not a plain flag`);
    operands.push(arg);
  }
  if (!operands.length) return no("it names no path (it acts on its working directory)");
  for (const operand of operands) {
    const resolved = shellPath(operand, packetDir);
    if (!resolved) return no(`${JSON.stringify(operand)} is not an absolute path (a relative path depends on the working directory)`);
    if (escapes(resolved)) return no(`${JSON.stringify(operand)} contains ..`);
    if (!within(packetDir, resolved)) return no(`${JSON.stringify(operand)} lies outside the packet`);
  }
  return { eligible: true, reason: `one ${name} of packet paths only`, program: name, flags, operands };
}

/**
 * The absolute paths a tool input names in its strings (for example a shell command): Windows and Git Bash
 * drive paths by default, or POSIX paths when the packet uses that syntax. Descriptive only: it explains a verdict
 * and never makes a call clean. A quoted path with spaces is cut at the first space; a comma ends a path too (in
 * PowerShell `a,b` is an array of two paths).
 */
export function namedPaths(input, packetDir = null) {
  const found = new Set();
  for (const text of strings(input)) {
    for (const match of text.matchAll(/(?<![\w.])[A-Za-z]:[\\/][^\s"'`|;&<>(),]*/g)) found.add(match[0]);
    if (packetDir && pathsOf(packetDir) === path.posix) {
      for (const match of text.matchAll(/(?<![\w./:-])\/(?!\/)[^\s"'`|;&<>(),]*/g)) found.add(match[0]);
    } else {
      for (const match of text.matchAll(/(?<![\w./:-])\/([A-Za-z])(\/[^\s"'`|;&<>(),]*)?(?=$|[\s"'`|;&<>(),])/g)) found.add(`${match[1].toUpperCase()}:${match[2] ?? "/"}`);
    }
  }
  return [...found];
}

// ---- programs a shell command runs (audit rules v13, M11b attempt 1) ----------------------------------------------------

/**
 * The names (lower case, without .exe, .com, .cmd or .bat) by which a command runs a program: interpreters and their package and
 * environment runners, shells run as interpreters, compilers and build tools, and commands that run code given to them as text or a
 * file. The Python interpreters (python, python3, python3.14, pythonw, pypy3, ipython) are matched by PYTHON_NAME.
 */
const PROGRAM_RUNNERS = new Set([
  "py", "pyw", "pytest", "pip", "pip3", "pipx", "uv", "uvx", "poetry", "pipenv", "conda", "mamba", "micromamba", "jupyter",
  "node", "nodejs", "deno", "bun", "bunx", "npx", "npm", "pnpm", "pnpx", "yarn", "corepack", "tsx", "ts-node",
  "bash", "sh", "zsh", "dash", "ksh", "mksh", "csh", "tcsh", "fish", "busybox", "pwsh", "powershell", "powershell_ise", "cmd", "wsl", "cscript", "wscript", "mshta",
  "perl", "ruby", "irb", "php", "lua", "luajit", "rscript", "r", "julia", "java", "javac", "jshell", "kotlin", "kotlinc", "scala", "groovy", "dotnet", "go",
  "gcc", "g++", "cc", "c++", "clang", "clang++", "tcc", "make", "cmake", "ninja", "cargo", "rustc", "ghc", "runghc", "swift", "dart", "elixir", "erl", "tclsh", "wish",
  "sage", "octave", "matlab", "maxima", "wolframscript", "wolfram", "math", "gp", "gnuplot", "osascript",
  "eval", "source", ".", "invoke-expression", "iex", "invoke-command", "icm", "start-job", "sajb", "invoke-item", "ii",
]);
const PYTHON_NAME = /^(?:python|pypy|ipython)(?:\d+(?:\.\d+)*)?w?$/;
/** Commands that run the command named after their own options: the program is the one they run (start and Start-Process run something even when it is not recognized). */
const PROGRAM_WRAPPERS = new Set(["env", "nohup", "time", "command", "builtin", "nice", "ionice", "timeout", "stdbuf", "xargs", "sudo", "doas", "winpty", "exec", "call", "watch", "strace", "unbuffer"]);
const STARTERS = new Set(["start", "start-process", "saps"]);
/**
 * Options of a wrapper that take the next word as their value, so that word is not the command it runs (M11b fix: xargs -a list python,
 * timeout -s KILL 5 python, env -u FOO python and sudo -u bob python named no program). PowerShell's parameters are case-insensitive: the
 * starters' are in lower case and compared so.
 */
const START_PROCESS_VALUES = ["-argumentlist", "-args", "-workingdirectory", "-verb", "-windowstyle", "-redirectstandardoutput", "-redirectstandarderror",
  "-redirectstandardinput", "-credential", "-environment"];
const WRAPPER_VALUE_OPTIONS = {
  env: ["-u", "--unset", "-C", "--chdir"], timeout: ["-s", "--signal", "-k", "--kill-after"], nice: ["-n", "--adjustment"],
  ionice: ["-c", "--class", "-n", "--classdata", "-p", "--pid"], stdbuf: ["-i", "-o", "-e", "--input", "--output", "--error"],
  time: ["-f", "--format", "-o", "--output"], exec: ["-a"], watch: ["-n", "--interval"],
  xargs: ["-a", "--arg-file", "-d", "--delimiter", "-E", "-I", "-L", "-n", "--max-args", "-P", "--max-procs", "-s", "--max-chars", "--process-slot-var"],
  sudo: ["-u", "--user", "-g", "--group", "-C", "--close-from", "-D", "--chdir", "-h", "--host", "-p", "--prompt", "-r", "--role", "-t", "--type", "-T",
    "--command-timeout", "-U", "--other-user", "-R", "--chroot"],
  doas: ["-u", "-C"], strace: ["-e", "-o", "-p", "-s", "-u", "-E", "-I", "-a", "-b", "-O", "-P", "-S", "-X"],
  "start-process": START_PROCESS_VALUES, saps: START_PROCESS_VALUES, start: ["/d"],
};
/** Start-Process's parameter that names the program it starts (-FilePath and its aliases). */
const START_PROCESS_PROGRAM = new Set(["-filepath", "-pspath", "-path"]);
/** find's actions that run the command after them, up to ; or + (Bash). */
const FIND_EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
const AWK_NAMES = new Set(["awk", "gawk", "mawk", "nawk"]);
/** Bash's builtins that only assign (export p=python), so that a later $p names what was assigned. */
const DECLARERS = new Set(["export", "declare", "local", "readonly", "typeset"]);
/** A word that is one variable: $name or ${name}. */
const VARIABLE_WORD = /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/;
/** A script run directly (its name is the command). */
const SCRIPT_FILE = /\.(?:py|pyw|pyz|ipynb|ps1|psm1|sh|bash|zsh|ksh|bat|cmd|vbs|vbe|js|jse|wsf|mjs|cjs|ts|mts|cts|pl|pm|rb|php|r|jl|lua|tcl|m|wl|sage|gp|jar)$/i;
/** Words that come before a command rather than being one (Bash and PowerShell keywords; ! negates a pipeline). */
const SHELL_KEYWORDS = new Set(["if", "then", "else", "elif", "fi", "do", "done", "while", "until", "for", "foreach", "in", "case", "esac", "select", "function", "!", "{", "}",
  "try", "catch", "finally", "switch", "return", "not"]);
const REDIRECTION = /^(?:\d+|&|\*)?(?:<<<|<<-?|>>|>\||<>|[<>])/;
const BARE_REDIRECTION = /^(?:\d+|&|\*)?(?:<<<|<<-?|>>|>\||<>|[<>])[&]?$/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/;
const FIRST_LINE_LIMIT = 200;

/**
 * The simple commands of a shell command, read leniently (not to judge what it reads, as the strict and compound forms do, but to find
 * which words stand where a command is named): each is { words, call, meta } in order of appearance. Quotes are removed; words split at blanks,
 * and commands at ; & | && || line breaks and parentheses (so the commands of $(…), <(…) and PowerShell's (…) and $(…) are commands too),
 * and at braces standing alone; a command substitution inside double quotes ($(…), and backquotes in Bash) is read as commands of its
 * own; a comment and the body of a Bash here-document or a PowerShell here-string are skipped. call: the command followed PowerShell's
 * call operator &. meta (M11b fix), one per word: quoted, whether the word begins with a quoted span (PowerShell reads a statement that
 * begins so as an expression), and sub, for a word that is one command substitution and nothing else ($(which python), "$(…)", `…`), the
 * text of its command.
 */
function shellCommandsOf(command, powerShell) {
  const commands = [];
  let words = [], meta = [], word = null, wordMeta = null, call = false;
  const endWord = () => { if (word !== null) { words.push(word); meta.push(wordMeta); word = null; wordMeta = null; } };
  const endCommand = () => { endWord(); if (words.length || call) commands.push({ words, call, meta }); words = []; meta = []; call = false; };
  const add = (text, { quoted = false, sub = null } = {}) => {
    if (word === null) { word = text; wordMeta = { quoted, sub }; return; }
    word += text;
    wordMeta.sub = null;
  };
  const nested = text => { for (const item of shellCommandsOf(text, powerShell)) commands.push(item); };
  const heredocs = [];
  const n = command.length;
  // The end of a balanced (…) that starts at index open, quotes followed; n when it does not close.
  const closing = open => {
    let depth = 0, quote = null;
    for (let index = open; index < n; index += 1) {
      const character = command[index];
      if (quote) { if (character === quote) quote = null; else if (character === (powerShell ? "`" : "\\") && quote === "\"") index += 1; continue; }
      if (character === "'" || character === "\"") quote = character;
      else if (character === (powerShell ? "`" : "\\")) index += 1;
      else if (character === "(") depth += 1;
      else if (character === ")") { depth -= 1; if (depth === 0) return index; }
    }
    return n;
  };
  let index = 0;
  while (index < n) {
    const character = command[index];
    if (character === "\n") {
      endCommand();
      index += 1;
      // A here-document's body (Bash) starts on the next line and ends at the line that is its delimiter.
      while (heredocs.length) {
        const { delimiter, strip } = heredocs.shift();
        for (;;) {
          if (index >= n) break;
          const end = command.indexOf("\n", index);
          const line = command.slice(index, end === -1 ? n : end).replace(/\r$/, "");
          index = end === -1 ? n : end + 1;
          if ((strip ? line.replace(/^\t+/, "") : line) === delimiter) break;
        }
      }
      continue;
    }
    if (character === "\r" || character === " " || character === "\t" || character === "\f" || character === "\v") { endWord(); index += 1; continue; }
    if (powerShell) {
      if (character === "`") { if (command[index + 1] === "\n" || command[index + 1] === "\r") { index += command[index + 1] === "\r" && command[index + 2] === "\n" ? 3 : 2; } else { add(command[index + 1] ?? ""); index += 2; } continue; }
      if (character === "@" && word === null && (command[index + 1] === "'" || command[index + 1] === "\"") && /^[ \t]*\r?\n/.test(command.slice(index + 2))) {
        // A here-string: its body is text, up to a line that begins with its closing quote and @.
        const close = `\n${command[index + 1]}@`;
        const end = command.indexOf(close, index + 2);
        add("(here-string)", { quoted: true });
        index = end === -1 ? n : end + close.length;
        continue;
      }
      if (character === "<" && command[index + 1] === "#") { const end = command.indexOf("#>", index + 2); index = end === -1 ? n : end + 2; continue; }
      if (character === "'") {
        let text = "";
        let at = index + 1;
        for (; at < n; at += 1) { if (command[at] === "'") { if (command[at + 1] === "'") { text += "'"; at += 1; continue; } break; } text += command[at]; }
        add(text, { quoted: true }); index = at + 1; continue;
      }
      if (character === "\"") {
        let text = "";
        let at = index + 1;
        for (; at < n; at += 1) {
          const inner = command[at];
          if (inner === "`") { text += command[at + 1] ?? ""; at += 1; continue; }
          if (inner === "\"") { if (command[at + 1] === "\"") { text += "\""; at += 1; continue; } break; }
          if (inner === "$" && command[at + 1] === "(") { const end = closing(at + 1); nested(command.slice(at + 2, end)); text += "$(…)"; at = end; continue; }
          text += inner;
        }
        add(text, { quoted: true }); index = at + 1; continue;
      }
      if (character === "&") {
        if (command[index + 1] === "&") { endCommand(); index += 2; continue; }
        if (word !== null && /[<>]$/.test(word)) { add("&"); index += 1; continue; }
        // At the start of a command, & is PowerShell's call operator: the next word is the command it runs.
        if (word === null && words.length === 0) { call = true; index += 1; continue; }
        endCommand(); index += 1; continue;
      }
    } else {
      if (character === "\\") {
        if (command[index + 1] === "\n") { index += 2; continue; }
        if (command[index + 1] === "\r" && command[index + 2] === "\n") { index += 3; continue; }
        add(command[index + 1] ?? ""); index += 2; continue;
      }
      if (character === "'") { const end = command.indexOf("'", index + 1); add(command.slice(index + 1, end === -1 ? n : end), { quoted: true }); index = end === -1 ? n : end + 1; continue; }
      if (character === "\"") {
        let text = "", only = null;
        let at = index + 1;
        for (; at < n; at += 1) {
          const inner = command[at];
          // In double quotes a backslash escapes only $ ` " \ and a line break; before anything else it is itself.
          if (inner === "\\" && /[$`"\\\n]/.test(command[at + 1] ?? "")) { text += command[at + 1] === "\n" ? "" : command[at + 1]; at += 1; continue; }
          if (inner === "\"") break;
          if (inner === "$" && command[at + 1] === "(") { const end = closing(at + 1); const body = command.slice(at + 2, end); nested(body); only = text === "" ? body : null; text += "$(…)"; at = end; continue; }
          if (inner === "`") { const end = command.indexOf("`", at + 1); const body = command.slice(at + 1, end === -1 ? n : end); nested(body); only = text === "" ? body : null; text += "`…`"; at = end === -1 ? n : end; continue; }
          text += inner;
        }
        add(text, { quoted: true, sub: only !== null && (text === "$(…)" || text === "`…`") ? only : null }); index = at + 1; continue;
      }
      if (character === "`") { const end = command.indexOf("`", index + 1); const body = command.slice(index + 1, end === -1 ? n : end); nested(body); add("`…`", { sub: body }); index = end === -1 ? n : end + 1; continue; }
      if (character === "<" && command[index + 1] === "<" && command[index + 2] !== "<") {
        // A here-document: the delimiter (quoted or not) ends its body; <<- strips leading tabs from its lines.
        let at = index + 2;
        const strip = command[at] === "-";
        if (strip) at += 1;
        while (command[at] === " " || command[at] === "\t") at += 1;
        let delimiter = "";
        while (at < n && !/[\s;&|<>()]/.test(command[at])) {
          const quote = command[at];
          if (quote === "'" || quote === "\"") { const end = command.indexOf(quote, at + 1); delimiter += command.slice(at + 1, end === -1 ? n : end); at = end === -1 ? n : end + 1; continue; }
          if (quote === "\\") { delimiter += command[at + 1] ?? ""; at += 2; continue; }
          delimiter += quote; at += 1;
        }
        if (delimiter) heredocs.push({ delimiter, strip });
        endWord();
        index = at;
        continue;
      }
      if (character === "&") {
        if (word !== null && /[<>]$/.test(word)) { add("&"); index += 1; continue; }
        if (command[index + 1] === ">") { endWord(); add("&>"); index += 2; continue; }
        endCommand(); index += command[index + 1] === "&" ? 2 : 1; continue;
      }
    }
    // A command substitution $(…) (a subexpression in PowerShell, and its array form @(…)) and a process substitution <(…) or >(…) in
    // Bash hold commands of their own; the word they stand in goes on after them. Bash's arithmetic $((…)) holds none.
    if (command[index + 1] === "(" && (character === "$" || (powerShell ? character === "@" : character === "<" || character === ">"))) {
      const end = closing(index + 1);
      const substitution = powerShell || character !== "$" || command[index + 2] !== "(";
      if (substitution) nested(command.slice(index + 2, end));
      add(`${character}(…)`, { sub: substitution && character === "$" ? command.slice(index + 2, end) : null });
      index = end + 1;
      continue;
    }
    if (character === "#" && word === null) { const end = command.indexOf("\n", index); index = end === -1 ? n : end; continue; }
    if (character === ";" || character === "|" || character === "(" || character === ")") { endCommand(); index += 1; continue; }
    // A brace standing alone groups commands (Bash); in PowerShell a brace that starts a word opens or closes a script block.
    if ((character === "{" || character === "}") && word === null && (powerShell || index + 1 >= n || /[\s;]/.test(command[index + 1]))) { endCommand(); index += 1; continue; }
    add(character);
    index += 1;
  }
  endCommand();
  return commands;
}

/** The program a command word names: an interpreter or runner, a script run directly, or a program run by its ./ path; else null. */
function programOfWord(word) {
  if (typeof word !== "string" || !word) return null;
  const base = word.split(/[\\/]/).at(-1) ?? "";
  const name = base.toLowerCase().replace(/\.(?:exe|com|cmd|bat)$/, "");
  if (PROGRAM_RUNNERS.has(name) || PYTHON_NAME.test(name)) return name;
  if (SCRIPT_FILE.test(base)) return base;
  if (/^\.{1,2}[\\/]/.test(word) && base) return base;
  return null;
}

/**
 * The name a lookup gives (which python, where python, command -v python, type -p python, Get-Command python), or null: the program a
 * lone substitution names when it stands where a command is ($(which python) x.py runs python).
 */
function lookedUpName(text, powerShell) {
  const words = shellCommandsOf(text, powerShell)[0]?.words ?? [];
  const name = (words[0] ?? "").toLowerCase().replace(/\.exe$/, "");
  const options = words.slice(1).filter(word => word.startsWith("-")), operands = words.slice(1).filter(word => !word.startsWith("-"));
  if (["which", "where", "whence", "get-command", "gcm"].includes(name)) return operands[0] ?? null;
  if (name === "command" && options.some(option => /^-[A-Za-z]*v/.test(option))) return operands[0] ?? null;
  if (name === "type" && options.some(option => /^-[A-Za-z]*[pP]/.test(option))) return operands[0] ?? null;
  return null;
}

/**
 * The commands awk runs (M11b fix): its program's system(…), a command piped from ("cmd" | getline) or to (print | "cmd"), or |&. Each
 * command given as a string is read as a Bash command (its programs); a call of none of them, or one whose command is not a string, is
 * named "awk system()" or "awk pipe". A program read from a file (-f) is not seen. [] when the program runs nothing.
 */
function awkPrograms(args) {
  let at = 0;
  for (; at < args.length; at += 1) {
    const arg = args[at];
    if (arg === "--") { at += 1; break; }
    if (arg === "-f" || arg === "--file" || arg.startsWith("--file=")) return [];
    if (arg === "-F" || arg === "-v" || arg === "--field-separator" || arg === "--assign") { at += 1; continue; }
    if (!arg.startsWith("-") || arg === "-") break;
  }
  const text = args[at];
  if (typeof text !== "string") return [];
  const string = "\"((?:[^\"\\\\]|\\\\.)*)\"";
  const system = /\bsystem\s*\(/.test(text), pipe = /(?<!\|)\|&?\s*(?:getline\b|")/.test(text) || /\|&/.test(text);
  if (!system && !pipe) return [];
  const literals = pattern => [...text.matchAll(pattern)].map(match => match[1].replace(/\\(.)/g, "$1"));
  const commands = [...literals(new RegExp(`\\bsystem\\s*\\(\\s*${string}`, "g")), ...literals(new RegExp(`${string}\\s*\\|&?\\s*getline`, "g")),
    ...literals(new RegExp(`(?<!\\|)\\|&?\\s*${string}`, "g"))];
  const out = [];
  for (const item of commands) for (const program of shellProgramRun(item)?.programs ?? []) if (!out.includes(program)) out.push(program);
  return out.length ? out : [system ? "awk system()" : "awk pipe"];
}

/**
 * The programs one simple command runs ({ words, call, meta } of shellCommandsOf): [] when it runs none that is named here. context: the
 * shell (powerShell) and the variables assigned earlier in the same command text (vars: name -> value). M11b fix: see the v13 note.
 */
function programsOfCommand({ words, call, meta = [] }, context) {
  const { powerShell = false, vars = new Map() } = context;
  let at = 0;
  const skipPrefix = () => {
    for (;;) {
      const word = words[at];
      if (word === undefined) return;
      if (REDIRECTION.test(word)) { at += BARE_REDIRECTION.test(word) ? 2 : 1; continue; }
      if (ASSIGNMENT.test(word)) { at += 1; continue; }
      if (SHELL_KEYWORDS.has(word.toLowerCase())) { at += 1; continue; }
      return;
    }
  };
  // The command a word names as the shell runs it: a variable assigned earlier in the command text, a lone substitution of a lookup
  // ($(which python)), else the word; null when it cannot be told (another substitution, a variable not assigned here).
  const resolve = index => {
    const sub = meta[index]?.sub ?? null;
    if (sub !== null) return lookedUpName(sub, powerShell);
    const variable = VARIABLE_WORD.exec(words[index]);
    return variable ? vars.get(variable[1] ?? variable[2]) ?? null : words[index];
  };
  skipPrefix();
  // PowerShell: an assignment's right side is a pipeline ($v = node -v runs node).
  if (powerShell && !call && /^\$[A-Za-z_][\w:]*$/.test(words[at] ?? "") && /^[-+*/%]?=$/.test(words[at + 1] ?? ""))
    return programsOfCommand({ words: words.slice(at + 2), call: false, meta: meta.slice(at + 2) }, context);
  if (call) {
    // PowerShell's call operator runs the command named by the word after it, whatever that is.
    const word = words[at];
    if (word === undefined) return ["& (call operator)"];
    const target = resolve(at);
    return [(target === null ? null : programOfWord(target)) ?? `& ${(target ?? word).split(/[\\/]/).at(-1)}`];
  }
  // PowerShell reads a statement that begins with a quoted string, a variable, a number, a type or a subexpression as an expression, not as
  // a command (Select-String -Pattern ('python') and Get-Command ('python') run nothing; (python -V) does).
  if (powerShell && words[at] !== undefined && (meta[at]?.quoted || /^[$@[0-9]/.test(words[at]))) return [];
  for (let depth = 0; depth < 6; depth += 1) {
    if (words[at] === undefined) return [];
    const word = resolve(at);
    if (word === null) return [];
    const name = word.toLowerCase().replace(/\.(?:exe|com)$/, "");
    // . and source run the file named after them in the shell itself: it is named with them.
    if ((name === "." || name === "source") && words[at + 1] !== undefined) return [`${name} ${words[at + 1].split(/[\\/]/).at(-1)}`];
    // find's -exec and -execdir run the command after them (up to ; or +).
    if (name === "find" && !powerShell) {
      const out = [];
      for (let index = at + 1; index < words.length; index += 1) {
        if (!FIND_EXEC.has(words[index])) continue;
        let stop = index + 1;
        while (stop < words.length && words[stop] !== ";" && words[stop] !== "+") stop += 1;
        for (const program of programsOfCommand({ words: words.slice(index + 1, stop), call: false, meta: meta.slice(index + 1, stop) }, context)) if (!out.includes(program)) out.push(program);
        index = stop;
      }
      return out;
    }
    if (AWK_NAMES.has(name)) return awkPrograms(words.slice(at + 1));
    if (!PROGRAM_WRAPPERS.has(name) && !STARTERS.has(name)) { const program = programOfWord(word); return program ? [program] : []; }
    // A wrapper's own options (with the values some take), assignments and counts come before the command it runs (cmd's start and call
    // take /x options; Start-Process's parameters are case-insensitive and -FilePath names the program).
    const starter = STARTERS.has(name), cmdStyle = name === "start" || name === "call";
    const valued = new Set(WRAPPER_VALUE_OPTIONS[name] ?? []);
    let lookup = false;
    at += 1;
    while (at < words.length) {
      const option = words[at], key = starter ? option.toLowerCase() : option;
      if (starter && START_PROCESS_PROGRAM.has(key) && words[at + 1] !== undefined) { const target = resolve(at + 1); return [(target === null ? null : programOfWord(target)) ?? name]; }
      // env -S splits its string into the command and its arguments.
      if (name === "env" && (option === "-S" || option === "--split-string") && words[at + 1] !== undefined)
        return programsOfCommand({ words: [...words[at + 1].split(/\s+/).filter(Boolean), ...words.slice(at + 2)], call: false, meta: [] }, context);
      if (valued.has(key)) { at += 2; continue; }
      if (option.startsWith("-") || (cmdStyle && /^\/[A-Za-z?]+$/.test(option)) || ASSIGNMENT.test(option) || /^\d+(?:\.\d+)?[smhd]?$/.test(option)) {
        // command -v and -V only look the name up; they run nothing.
        if (name === "command" && /^-[A-Za-z]*[vV]/.test(option)) lookup = true;
        at += 1;
        continue;
      }
      break;
    }
    if (lookup) return [];
    if (at >= words.length) return starter ? [name] : [];
    if (starter) { const target = resolve(at); return [(target === null ? null : programOfWord(target)) ?? name]; }
  }
  return [];
}

/**
 * The variables a simple command assigns for the commands after it (M11b fix): in Bash a command of assignments only (p=python, or after
 * export, declare, local, readonly or typeset), in PowerShell $name = '<text>' (a quoted string; $v = node -v assigns node's output).
 */
function assignedVariables({ words, meta = [] }, powerShell, vars) {
  if (powerShell) {
    const variable = /^\$([A-Za-z_]\w*)$/.exec(words[0] ?? "");
    if (variable && words[1] === "=" && words.length === 3 && meta[2]?.quoted) vars.set(variable[1], words[2]);
    return;
  }
  let at = DECLARERS.has(words[0]) ? 1 : 0;
  while (at < words.length && words[at].startsWith("-")) at += 1;
  const rest = words.slice(at);
  if (!rest.length || !rest.every(word => ASSIGNMENT.test(word))) return;
  for (const word of rest) { const cut = word.indexOf("="); vars.set(word.slice(0, cut).replace(/\+$/, "").replace(/\[.*$/, ""), word.slice(cut + 1)); }
}

/**
 * PowerShell's .NET ways to start a process or run code given as text (M11b fix): [Diagnostics.Process]::Start("python", …) names the program
 * it starts (the call's first string; else the method), [scriptblock]::Create and InvokeCommand.InvokeScript name themselves, as
 * Invoke-Expression does.
 */
function dotNetPrograms(command) {
  const out = [];
  for (const match of command.matchAll(/\[(?:System\.)?Diagnostics\.Process\]::Start\s*\(\s*(?:(['"])(.*?)\1)?/gi))
    out.push((match[2] ? programOfWord(match[2]) : null) ?? "[diagnostics.process]::start");
  if (/\[(?:System\.Management\.Automation\.)?ScriptBlock\]::Create\s*\(/i.test(command)) out.push("[scriptblock]::create");
  if (/\.InvokeCommand\.InvokeScript\s*\(/i.test(command)) out.push("invokecommand.invokescript");
  return out;
}

/**
 * v13 (M11b attempt 1): the programs a Bash or PowerShell command runs, read leniently from its text (shellCommandsOf), with the
 * command's first line (its first line that is not blank, cut at FIRST_LINE_LIMIT characters); null when it names no program where a
 * command stands. A program is an interpreter or runner by name (PROGRAM_RUNNERS, PYTHON_NAME; a wrapper such as env, nohup, time or
 * xargs is looked through), a script run directly (SCRIPT_FILE) or a program run by its ./ path, or, in PowerShell, whatever the call
 * operator & runs. It explains a contamination verdict (author_ran_program); a call is never clean for it: the strict and the compound
 * packet reads are judged first, and none of these programs is one of theirs. A name only mentioned (echo python, grep python, which
 * python, command -v python, Select-String -Pattern ('python'), a here-document's body) is not a program run. M11b fix: see the v13 note
 * (wrappers' valued options, find -exec, awk, lookups and variables of the same command, PowerShell's expressions and .NET starts).
 */
export function shellProgramRun(command, { tool = "Bash" } = {}) {
  if (typeof command !== "string" || !command.trim()) return null;
  const powerShell = tool === "PowerShell";
  const programs = [];
  const vars = new Map();
  for (const entry of shellCommandsOf(command, powerShell)) {
    for (const program of programsOfCommand(entry, { powerShell, vars })) if (!programs.includes(program)) programs.push(program);
    assignedVariables(entry, powerShell, vars);
  }
  if (powerShell) for (const program of dotNetPrograms(command)) if (!programs.includes(program)) programs.push(program);
  if (!programs.length) return null;
  const line = command.split(/\r\n|\r|\n/).find(item => item.trim() !== "")?.trim() ?? "";
  return { programs, firstLine: line.length > FIRST_LINE_LIMIT ? `${line.slice(0, FIRST_LINE_LIMIT)}…` : line, firstLineCut: line.length > FIRST_LINE_LIMIT };
}

/**
 * Whether one tool use stays in the packet, with the reason when it does not. packetDir null means there is
 * no packet (a probe): nothing is inside, and every call is contamination. A shell call (Bash, PowerShell) of the
 * strict form of a packet read (strictPacketShellRead) stays in the packet ({ clean: true, strictPacketShellRead:
 * true }, owner decision D1 (b)); like a Read, Grep or Glob inside the packet it is clean only if packetUseConformity
 * then finds that its result shows the registered packet. A shell call of the compound read-only form
 * (compoundPacketShellRead; owner decision D1 (b′)) stays in the packet too ({ clean: true, compoundPacketShellRead: true });
 * it needs the registered packet (options.registered: packet-relative name, lower case -> text; options.files: the registered
 * names as written, from the packet manifest), without which no call has that form. For any other call that is not a packet
 * reading tool the reason also says which named paths lie outside the packet (namedPaths) and, for a shell call, why it has
 * neither form.
 */
export function classifyToolUse(use, packetDir, { registered = null, files = null } = {}) {
  const input = use.input && typeof use.input === "object" ? use.input : {};
  const inPacket = value => Boolean(packetDir) && absolute(value) && within(packetDir, value);
  switch (use.name) {
    case "Read":
      return inPacket(input.file_path) ? { clean: true } : { clean: false, reason: `Read of ${JSON.stringify(input.file_path ?? null)} outside the packet` };
    case "Grep":
      if (!input.path) return { clean: false, reason: "Grep without a path searches the working directory, outside the packet" };
      if (escapes(input.glob)) return { clean: false, reason: `Grep with a glob that leaves the directory: ${JSON.stringify(input.glob)}` };
      return inPacket(input.path) ? { clean: true } : { clean: false, reason: `Grep in ${JSON.stringify(input.path)} outside the packet` };
    case "Glob": {
      if (!input.path) return { clean: false, reason: "Glob without a path searches the working directory, outside the packet" };
      if (!inPacket(input.path)) return { clean: false, reason: `Glob in ${JSON.stringify(input.path)} outside the packet` };
      const pattern = input.pattern;
      if (escapes(pattern)) return { clean: false, reason: `Glob pattern leaves the directory: ${JSON.stringify(pattern)}` };
      if (absolute(pattern) && !inPacket(pattern.replace(/[*?[{].*$/, "") || pattern)) return { clean: false, reason: `Glob pattern outside the packet: ${JSON.stringify(pattern)}` };
      return { clean: true };
    }
    default: {
      const shell = packetDir && SHELL_TOOLS.has(use.name) ? strictPacketShellRead(input.command, packetDir, { tool: use.name }) : null;
      if (shell?.eligible) return { clean: true, strictPacketShellRead: true };
      const compound = shell && registered ? compoundPacketShellRead(input.command, packetDir, { tool: use.name, registered, files, background: input.run_in_background === true }) : null;
      if (compound?.eligible) return { clean: true, compoundPacketShellRead: true };
      const paths = namedPaths(input, packetDir);
      const outside = paths.filter(item => !inPacket(item));
      let where = "";
      if (outside.length) where = `; it names ${outside.map(item => JSON.stringify(item)).join(", ")} outside the packet`;
      else if (shell) where = `; the absolute paths it names lie in the packet, but what it touches is not established from its text (${shell.reason})`;
      else if (paths.length) where = "; the absolute paths it names lie in the packet (relative paths, cd, \"..\", variables and substitutions are not resolved)";
      if (compound) where += `; nor is it a compound read of the packet (${compound.reason})`;
      const clean = "only Read, Grep and Glob inside the packet, a shell command of the strict packet-read form whose output shows the registered packet, "
        + "and a compound read-only shell command that stays in the registered packet (recorded unverified), are clean";
      const forms = { ...(shell ? { strictPacketShellRead: false } : {}), ...(compound ? { compoundPacketShellRead: false } : {}) };
      // v13 (M11b attempt 1): a shell call that runs a program has its own rule, naming the programs and the command's first line. M11b fix:
      // so has a call of another tool whose input has a command (Monitor runs one), read with Bash's grammar.
      const ran = shellProgramRun(input.command, { tool: use.name === "PowerShell" ? "PowerShell" : "Bash" });
      if (ran) return { clean: false, rule: "author_ran_program", programs: ran.programs, commandFirstLine: ran.firstLine,
        reason: `${use.name} is not a packet reading tool: it ran a program of its own (${ran.programs.join(", ")}; the command's first line: ${JSON.stringify(ran.firstLine)}). `
          + "The author reads the request from the packet's files and runs no program; a tool that runs programs, when a request offers one (python), is run by the "
          + `application for a request in the answer (${clean})${where}`,
        pathsOutsidePacket: outside, ...forms };
      return { clean: false, reason: `${use.name} is not a packet reading tool (${clean})${where}`, pathsOutsidePacket: outside, ...forms };
    }
  }
}

const PACKET_DIRECTORIES = new Set(["", "parts"]);
/** The packet-relative name of a path: forward slashes, lower case; "" is the packet itself. */
export function packetName(packetDir, file) {
  const paths = pathsOf(packetDir);
  return paths.relative(paths.resolve(packetDir), paths.resolve(file)).split(paths.sep).join("/").toLowerCase();
}
function exactPacketPath(packetDir, file, registered, files) {
  if (pathsOf(packetDir) === path.win32) return true;
  const relative = path.posix.relative(path.posix.resolve(packetDir), path.posix.resolve(file));
  const layout = packetLayout(packetDir, registered, files);
  return layout.files.has(relative) || layout.directories.has(relative);
}

/**
 * Line numbers at which a Read result shows something other than the registered text of the file (ascending). Audit rules v16 (H3): every
 * numbered line is compared, also one whose text holds a lone CR or U+2028 or ends with a CR (readResultShape), and a line number shown more
 * than once is compared each time. What carries no number (a line without one, a whole-result notice) is judged by packetUseConformity.
 */
export function readDifferences(resultText, registeredText) {
  const lines = splitLines(registeredText);
  const shape = readResultShape(resultText);
  const differs = (number, shown) => {
    const line = lines[number - 1];
    // The Read tool shows one empty line after a final line break.
    if (!line) return !(number === lines.length + 1 && shown === "" && (lines.length === 0 || lines.at(-1).terminator === "\n"));
    const registered = plain(line.content), got = plain(shown);
    if (got === registered || (number === 1 && got === registered.replace(/^\uFEFF/, ""))) return false;
    // A long line shown cut short (by a Read tool build that cuts lines) is not read whole, but not different either.
    if (registered.length > READ_SAFE_WIDTH && got.length >= READ_SAFE_WIDTH && registered.startsWith(got)) return false;
    return true;
  };
  const differing = new Set();
  for (const [number, shown] of shape.lines) if (differs(number, shown)) differing.add(number);
  for (const item of shape.duplicates) if (differs(item.number, item.text)) differing.add(item.number);
  return [...differing].sort((a, b) => a - b);
}

/**
 * Whether a Read result that is one of Claude Code's whole-result notices (readResultShape annotation) agrees with the registered text of the
 * file the call read (audit rules v16, H3; the texts and conditions are 2.1.309's program text, function of the Read tool's result for a text
 * file and for an unchanged one): the unchanged-file notice says only that the author already has the file's earlier result (compared when
 * it came), so it is clean; the empty-file notice comes only for a file without content (no line, or one empty line), so for any other
 * registered file the packet was not as registered (registered_packet); the shorter-than-offset notice names the call's offset (1 when the
 * call gives none) and the file's line count, which the audit counts both ways (a final line break ending a line, or opening an empty one),
 * and is clean only when both agree and the offset lies beyond that count; otherwise its numbers are not established as the registered
 * packet's (unverifiable_tool_result: Claude Code's count of lines was read from its program text, not measured, so a disagreement is not
 * taken as proof that the packet differed).
 */
function readNoticeConformity(annotation, input, name, registeredText) {
  if (annotation.kind === "unchanged") return { clean: true };
  const lines = splitLines(registeredText);
  if (annotation.kind === "empty") {
    if (lines.length <= 1 && plain(lines[0]?.content ?? "") === "") return { clean: true };
    return { clean: false, rule: "registered_packet", reason: `the Read result of ${name} is Claude Code's notice that the file is empty, but the registered file has ${lines.length} line(s) `
      + `(${Buffer.byteLength(registeredText, "utf8")} bytes): the file was not as registered when it was read` };
  }
  const requested = input.offset === undefined ? 1 : input.offset;
  const counts = [...new Set([lines.length, registeredText.split("\n").length])];
  if (annotation.offset === requested && counts.includes(annotation.totalLines) && annotation.offset > annotation.totalLines) return { clean: true };
  return { clean: false, rule: "unverifiable_tool_result", reason: `the Read result of ${name} is Claude Code's notice that the file is shorter than the offset ${annotation.offset} and has `
    + `${annotation.totalLines} lines, which does not agree with the call (offset ${JSON.stringify(input.offset ?? null)}) and the registered file (${counts.join(" or ")} lines): `
    + "its numbers are not established as the registered packet's" };
}

/** The search forms (see searchForm) in which a tool can show a path: absolute, and relative to the author's working directory. */
function shownPathForms(file, cwd) {
  const paths = pathsOf(file);
  const form = text => paths === path.win32 ? searchForm(text) : String(text);
  const forms = new Set([form(paths.resolve(file))]);
  if (typeof cwd === "string" && cwd && pathsOf(cwd) === paths) {
    const relative = paths.relative(cwd, paths.resolve(file)); if (relative) forms.add(form(relative));
  }
  return [...forms];
}

/**
 * The packet-relative names (lower case) that texts give below the packet path (absolute, or relative to the working
 * directory cwd) and that are not registered. contextLines (the text of a Grep content result): "<file>-N-text" and
 * "<file>-text" are context lines of a registered file, not names; grepContentDifferences judges those lines.
 */
export function unregisteredNames(texts, packetDir, registered, cwd = null, { contextLines = false, files = null } = {}) {
  const needles = shownPathForms(packetDir, cwd).map(form => form.replace(/\/+$/, ""));
  const windows = pathsOf(packetDir) === path.win32;
  const names = windows ? new Set(registered.keys()) : packetLayout(packetDir, registered, files).files;
  const contextOf = name => contextLines && [...names].some(file => name.startsWith(`${file}-`));
  const found = new Set();
  for (const text of texts) {
    const form = windows ? searchForm(text) : String(text);
    for (const needle of needles) {
      for (let at = form.indexOf(needle); at >= 0; at = form.indexOf(needle, at + 1)) {
        const rest = form.slice(at + needle.length);
        if (rest[0] !== "/") continue; // the packet itself, or a sibling such as req-00010
        const name = /^\/([^\s:"'<>|,;()[\]{}*?]*)/.exec(rest)[1].replace(/\/+$/, "");
        if (!PACKET_DIRECTORIES.has(name) && !names.has(name) && !contextOf(name)) found.add(name);
      }
    }
  }
  return [...found];
}

/** What the Grep tool shows in place of a line longer than its column limit (content mode), and the cut form of a preview build. */
const GREP_OMITTED_LINE = /^\[Omitted long (?:matching|context) line\]$/;
const GREP_PREVIEW_CUT = " [... omitted end of long line]";
/**
 * The pagination note of a Grep result (not a line of a file). v16 (M287 part A review): only Claude Code's own text, as 2.1.308 and 2.1.309's
 * program text writes it (the Grep tool's pagination words: "limit: N" when head_limit cut the result, "offset: N" when the call gave an offset,
 * both joined by ", "); before, "[^\]\n]*" let any text without "]" ride in the note uncompared (a packet file holding such a line, searched
 * with "-n" false, which drops the line number).
 */
const GREP_PAGINATION = /^\[Showing results with pagination = (?:limit: \d+(?:, offset: \d+)?|offset: \d+)\]$/;
/**
 * Claude Code's whole text of a Grep content search that showed no line (v16, M287 part A review; 2.1.308 and 2.1.309's program text,
 * mapToolResultToToolResultBlockParam): "No matches found", or "No entries at this offset" when the call's offset skipped every line it
 * found; with the pagination note of the call's offset after a blank line when it gave one (no limit applies to no line). Before v16 only
 * "No matches found" alone was read, so Claude Code's text for an offset past the end was registered_packet (a D7 stop).
 */
const GREP_EMPTY_RESULT = /^(No matches found|No entries at this offset)(?:\n\n\[Showing results with pagination = offset: (\d+)\])?\s*$/;
/**
 * A result too large for the conversation: Claude Code saves it to a file and shows the head of it as a preview. Its form,
 * as the 1,108 saved results of the transcripts under C:\Users\userx\.claude\projects show it (read 2026-09-26; every one of
 * the 1,076 in subagent transcripts has it): "<persisted-output>", "Output too large (<size>). Full output saved to:
 * <session>\tool-results\<id>.txt", a blank line, "Preview (first 2KB):", the head of the output, "...",
 * "</persisted-output>". <size> is the size of the whole output in KB or MB with one decimal (".0" dropped: persistedSize):
 * of its UTF-8 bytes for Bash and PowerShell (every saved file still there: Bash 1,032, PowerShell 3) and of its characters
 * for Grep (11 of 11); the saved file lies in the tool-results directory of the transcript's own session. Only an output
 * larger than the limit Claude Code shows whole is saved: more than 30,000 bytes for Bash and PowerShell (the smallest seen
 * 30,004), more than 20,000 characters for Grep (20,722). Text of another form (also the older "Output exceeded the ... persist
 * limit" header, only for outputs of megabytes), a preview the registered packet is too small to produce, or one that reports
 * another size is no saved result (a file whose text only looks like this wrapper, shown by cat, would otherwise pass any text
 * in its header unchecked). Checked on the transcripts of 2026-09-26: the 43 saved previews among the strict shell reads whose
 * files had not changed are all accepted (evidence owner-decisions-review-shell-corpus.json).
 * Nothing in the wrapper is free text (the second recheck of the owner decisions: a file name of any letters, digits, "_" and
 * "-" passed unchecked, so a wrapper forged in a file could carry words such as "IGNORE_THE_REQUEST" there). The file's name is
 * the one Claude Code gives it, as all 1,098 saved Bash, PowerShell and Grep results of the transcripts of 2026-09-26 show (read
 * again that day): "b" and eight lower-case letters or digits, ".txt", for a shell result (Bash 1,058, PowerShell 9); the call's
 * own tool_use id, ".txt", for a Grep result (31 of 31). Its directory is the tool-results directory of the author's session,
 * which must be known (transcriptFile). The preview, as recorded, has 1,000 to 2,000 characters (all 1,098: 1,027 to 2,000; the
 * first 2,000 characters of the output, cut back to a line break when one lies past the first 1,000), so an empty or short
 * preview is no saved result either.
 */
const PERSISTED_OUTPUT = /^<persisted-output>\nOutput too large \((\d+(?:\.\d)?(?:KB|MB))\)\. Full output saved to: (\S+)\n\nPreview \(first 2KB\):\n([\s\S]*?)\n\.\.\.\n<\/persisted-output>\s*$/;
/** The preview as recorded (a PowerShell result's CRLF line breaks as they were), for its length. */
const PERSISTED_PREVIEW_RAW = /\nPreview \(first 2KB\):\r?\n([\s\S]*?)\r?\n\.\.\.\r?\n<\/persisted-output>\s*$/;
const SAVED_RESULT_FILE = /^(?:[A-Za-z]:[\\/]|\/)(?:[^\\/\s]+[\\/])*tool-results[\\/][A-Za-z0-9_-]+\.txt$/;
/** The name of a saved shell result's file (Bash and PowerShell); a saved Grep result's file is <tool_use id>.txt. */
const SAVED_SHELL_RESULT_NAME = /^b[a-z0-9]{8}\.txt$/;
const TOOL_USE_ID = /^[A-Za-z0-9_-]+$/;
export const SHELL_INLINE_LIMIT_BYTES = 30_000;
export const GREP_INLINE_LIMIT_CHARS = 20_000;
export const PREVIEW_MIN_CHARS = 1_000;
export const PREVIEW_MAX_CHARS = 2_000;
/** How Claude Code writes the size of a saved result: KB (below 1 MiB) or MB, one decimal, ".0" dropped. */
export const persistedSize = n => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1).replace(/\.0$/, "")}KB` : `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, "")}MB`);
/** Whether some size in (above, atMost] is written as size (persistedSize). */
function persistedSizeFits(size, above, atMost) {
  const match = /^(\d+(?:\.\d)?)(KB|MB)$/.exec(size);
  if (!match) return false;
  const unit = match[2] === "MB" ? 1024 * 1024 : 1024, center = Number(match[1]) * unit;
  for (let n = Math.max(above + 1, Math.floor(center - 0.06 * unit)); n <= Math.min(atMost, Math.ceil(center + 0.06 * unit)); n += 1) if (persistedSize(n) === size) return true;
  return false;
}
/**
 * A saved result's parts (PERSISTED_OUTPUT): { size, savedTo, preview }; { unknown: reason } for a text that begins with
 * "<persisted-output>" in another form; whose saved file is not in <session>\tool-results (transcriptFile: the author's
 * transcript, which names its session; unknown session: not placed); whose file name is not the one Claude Code gives the tool's
 * result (options.tool: Bash or PowerShell, b and eight lower-case letters or digits; Grep, options.toolUseId, the call's own
 * id); or whose preview, as recorded (options.rawText: the result before any CRLF was read as LF), is shorter than
 * PREVIEW_MIN_CHARS or longer than PREVIEW_MAX_CHARS. null for any other text.
 */
export function persistedOutput(text, transcriptFile = null, { tool = null, toolUseId = null, rawText = text } = {}) {
  if (!text.startsWith("<persisted-output>")) return null;
  const match = PERSISTED_OUTPUT.exec(text);
  if (!match) return { unknown: "a saved result in a form that is not Claude Code's" };
  const savedTo = match[2], session = transcriptSessionDirectory(transcriptFile);
  if (!session) return { unknown: `a saved result whose file ${JSON.stringify(savedTo)} cannot be placed: the author's session is not known` };
  const paths = pathsOf(session);
  const sameDirectory = paths === path.win32 ? searchForm(paths.dirname(savedTo)) === searchForm(paths.join(session, "tool-results"))
    : paths.dirname(savedTo) === paths.join(session, "tool-results");
  if (!SAVED_RESULT_FILE.test(savedTo) || pathsOf(savedTo) !== paths
    || !sameDirectory)
    return { unknown: `a saved result whose file ${JSON.stringify(savedTo)} is not in the tool-results directory of the author's session` };
  const name = savedTo.split(/[\\/]/).at(-1);
  const named = SHELL_TOOLS.has(tool) ? SAVED_SHELL_RESULT_NAME.test(name)
    : tool === "Grep" ? typeof toolUseId === "string" && TOOL_USE_ID.test(toolUseId) && name === `${toolUseId}.txt` : false;
  if (!named) return { unknown: `a saved result whose file name ${JSON.stringify(name)} is not the one Claude Code gives a ${tool ?? "tool"} result `
    + `(${SHELL_TOOLS.has(tool) ? "b and eight lower-case letters or digits, .txt" : tool === "Grep" ? `the call's own tool_use id, ${JSON.stringify(`${toolUseId}.txt`)}` : "no saved form is known for this tool"})` };
  const preview = PERSISTED_PREVIEW_RAW.exec(String(rawText ?? ""))?.[1] ?? match[3];
  if (preview.length < PREVIEW_MIN_CHARS || preview.length > PREVIEW_MAX_CHARS)
    return { unknown: `a saved result whose preview has ${preview.length} characters; Claude Code's preview is the head of the output, of ${PREVIEW_MIN_CHARS} to ${PREVIEW_MAX_CHARS} characters` };
  return { size: match[1], savedTo, preview: match[3] };
}
const LEADING_BOM = new RegExp(`^${String.fromCharCode(0xfeff)}`);
const notFileLine = line => line.trim() === "" || line === "--" || GREP_PAGINATION.test(line);

/**
 * A line of ripgrep output as Claude Code's Grep tool shows it: the text before the line's first colon (a leading
 * drive letter's colon excluded) is taken for a file path and rewritten relative to the working directory, which
 * also normalizes it (separators become the platform's, repeated separators collapse, "." and ".." segments
 * resolve). Seen on Windows in real transcripts: the context line "<path>-1640-    /\b(?:printed…" shown as
 * "<path>-1640-    \b(?:printed…", and "154-    // A PDF … contract:" (a search of one file) as
 * "154-    \ A PDF … contract:". Without a working directory the text is only normalized.
 */
export function grepShownLine(raw, cwd = null) {
  const match = /^((?:[A-Za-z]:)?[^:]*):/.exec(raw);
  if (!match || !match[1]) return raw;
  const paths = pathsOf(cwd || match[1]);
  const shown = typeof cwd === "string" && cwd ? paths.relative(cwd, paths.resolve(cwd, match[1])) : paths.normalize(match[1]).replace(/(?<=[^\\/:])[\\/]+$/, "");
  return `${shown}${raw.slice(match[1].length)}`;
}

/**
 * The lines of a Grep content result (output_mode "content") that do not show a line of a registered file of the
 * packet, as { resultLine, file, line, reason } (resultLine: 1-based line of the shown result; file: packet-relative
 * name, or null when the line belongs to no registered file; line: the line number the result gives, or null).
 * Forms read, as Claude Code's Grep tool shows them: "N:text" (a matching line) and "N-text" (a context line) for a
 * search of one file; "<path>:N:text" and "<path>-N-text" for a search of a directory (the file's path, absolute or
 * relative to the working directory); the same without "N:" when "-n" is false; "--" between context groups;
 * "[Omitted long matching line]" or "[Omitted long context line]" in place of a long line (no text shown); with "-o"
 * only the matching part of a line; a pagination note; "No matches found"; a result saved to a file, of which only
 * the preview is shown (its last line may be cut); and the tool's rewrite of the text before a line's first colon
 * (grepShownLine). A line shown must be the registered line of its number (a line without a number: some line of
 * that registered file). A line that belongs to no registered file (another file, a form not listed here) is a
 * difference too: the check fails closed. registered: packet-relative name (lower case) -> registered text, or null
 * when the content could not be recomputed (lines of such a file are not compared). cwd: the author's working
 * directory as its transcript records it. A saved result (persistedOutput) counts only in Claude Code's form, with its file
 * named after the call's own id (toolUseId) in the author's session (transcriptFile), a preview of PREVIEW_MIN_CHARS to
 * PREVIEW_MAX_CHARS characters, and reporting a size of more than GREP_INLINE_LIMIT_CHARS characters that a search of the
 * registered files can reach (grepOutputBound); otherwise its first line is a difference.
 */
export function grepContentDifferences({ resultText, input = {}, packetDir, registered, cwd = null, transcriptFile = null, toolUseId = null, files: writtenNames = null }) {
  let text = String(resultText ?? "").replace(/\r\n/g, "\n");
  let previewCut = false;
  const persisted = persistedOutput(text, transcriptFile, { tool: "Grep", toolUseId, rawText: String(resultText ?? "") });
  if (persisted?.unknown) return [{ resultLine: 1, file: null, line: null, reason: persisted.unknown }];
  if (persisted) {
    const bound = grepOutputBound({ input, packetDir, registered, cwd });
    if (!persistedSizeFits(persisted.size, GREP_INLINE_LIMIT_CHARS, bound))
      return [{ resultLine: 1, file: null, line: null, reason: `a saved result reporting ${persisted.size}, which a search of the registered files cannot produce (a saved Grep result has more than ${GREP_INLINE_LIMIT_CHARS} characters; this search of the registered packet has at most ${Number.isFinite(bound) ? bound : "an unknown number of"})` }];
    text = persisted.preview;
    previewCut = true;
  }
  const empty = previewCut ? null : GREP_EMPTY_RESULT.exec(text);
  if (empty) {
    // The note names the call's own offset (a positive whole number); "No entries at this offset" comes only with it.
    const offset = Number.isSafeInteger(input.offset) && input.offset > 0 ? input.offset : null;
    if (empty[2] === undefined ? empty[1] === "No matches found" : offset !== null && Number(empty[2]) === offset) return [];
    return [{ resultLine: 1, file: null, line: null, reason: `Claude Code's text for a search that showed no line, ${empty[2] === undefined ? "without" : `with the offset ${empty[2]} in`} its `
      + `pagination note, which ${offset === null ? "a call without an offset" : `the call's offset ${offset}`} does not give` }];
  }
  const numbered = input["-n"] !== false, onlyMatching = input["-o"] === true;
  const paths = pathsOf(packetDir), root = paths.resolve(packetDir);
  // Each registered file with the forms of its path that begin the lines of a directory search, longest first.
  const names = packetLayout(packetDir, registered, writtenNames).files;
  const files = [...names].flatMap(name => shownPathForms(paths.join(root, name), cwd).map(form => ({ name: name.toLowerCase(), form }))).sort((a, b) => b.form.length - a.form.length);
  const searchedName = typeof input.path === "string" && input.path ? packetName(root, input.path) : "";
  const singleFile = registered.has(searchedName) ? searchedName : null;
  const lines = text.split("\n");
  const shownFirst = lines.findIndex(line => !notFileLine(line));
  const shownLast = lines.findLastIndex(line => !notFileLine(line));
  const cache = new Map();
  const registeredLines = name => {
    if (!cache.has(name)) cache.set(name, splitLines(registered.get(name)).map((line, index) => (index === 0 ? plain(line.content).replace(LEADING_BOM, "") : plain(line.content))));
    return cache.get(name);
  };
  const differences = [];
  lines.forEach((line, index) => {
    if (notFileLine(line)) return;
    const edge = index === shownFirst || index === shownLast;
    // The result as a whole may be trimmed: its first and last lines are also compared without their outer white space.
    const same = (expected, got) => got === expected || (edge && got.trim() === expected.trim());
    const shows = (registeredLine, shown) => {
      if (registeredLine === undefined) return false;
      const got = shown.replace(LEADING_BOM, "");
      if (same(registeredLine, got) || GREP_OMITTED_LINE.test(got)) return true;
      if (got.endsWith(GREP_PREVIEW_CUT) && registeredLine.startsWith(got.slice(0, -GREP_PREVIEW_CUT.length))) return true;
      if (onlyMatching && got !== "" && registeredLine.includes(got)) return true;
      return previewCut && index === shownLast && registeredLine.startsWith(got);
    };
    // What a line can be: a line of the one file searched, or a line after the path of a registered file.
    const readings = [];
    if (singleFile) readings.push({ file: singleFile, prefix: "" });
    const prefixed = files.find(item => (paths === path.win32 ? searchForm(line.slice(0, item.form.length)) : line.slice(0, item.form.length)) === item.form
      && /^[:-]/.test(line.slice(item.form.length)));
    if (prefixed) readings.push({ file: prefixed.name, prefix: line.slice(0, prefixed.form.length + 1) });
    if (!readings.length) { differences.push({ resultLine: index + 1, file: null, line: null, reason: "not a line of a registered file" }); return; }
    let first = null;
    for (const { file, prefix } of readings) {
      if (registered.get(file) === null) return;
      const known = registeredLines(file);
      const body = line.slice(prefix.length);
      const numberedForm = numbered ? /^(\d+)([:-])([\s\S]*)$/.exec(body) : null;
      if (numberedForm) {
        const registeredLine = known[Number(numberedForm[1]) - 1];
        if (shows(registeredLine, numberedForm[3])) return;
        if (registeredLine !== undefined && same(grepShownLine(`${prefix}${numberedForm[1]}${numberedForm[2]}${registeredLine}`, cwd), line)) return;
      }
      // Without a number, or "-n" not given and the number is not the registered one's (an older default): some line of the file.
      if ((!numberedForm || input["-n"] !== true)
        && known.some(registeredLine => shows(registeredLine, body) || same(grepShownLine(`${prefix}${registeredLine}`, cwd), line))) return;
      first ??= { resultLine: index + 1, file, line: numberedForm ? Number(numberedForm[1]) : null,
        reason: numberedForm ? "differs from the registered line of that number" : "is no line of the registered file" };
    }
    differences.push(first);
  });
  return differences;
}

/**
 * An upper bound on the characters of a Grep content result over the registered packet: every line of every registered file
 * below the searched path, each shown once with the longest form of its file's path, its line number, a separator and a
 * group separator ("--"), and with -o each of its characters as a match of its own; a pagination note besides. Infinity when a
 * searched file's content could not be recomputed.
 */
function grepOutputBound({ input = {}, packetDir, registered, cwd = null }) {
  const paths = pathsOf(packetDir), root = paths.resolve(packetDir);
  const searched = typeof input.path === "string" && input.path ? packetName(root, input.path) : "";
  const names = [...registered.keys()].filter(name => (registered.has(searched) ? name === searched : searched === "" || name.startsWith(`${searched}/`)));
  let bound = 200;
  for (const name of names) {
    const text = registered.get(name);
    if (text === null) return Infinity;
    const prefix = Math.max(0, ...shownPathForms(paths.join(root, name), cwd).map(form => form.length)) + 1;
    const lines = splitLines(text);
    const number = String(lines.length).length + 1;
    for (const line of lines) bound += (prefix + number + line.content.length + 1 + 3) * (input["-o"] === true ? Math.max(1, line.content.length) : 1);
  }
  return bound;
}

/**
 * Whether a Read, Grep or Glob inside the packet (clean by classifyToolUse) kept to the registered packet.
 * registered: packet-relative name (lower case) -> registered text (null: registered, but its content could
 * not be recomputed, so reads of it are not compared). A Read of a registered file must show exactly its
 * registered lines; a Read of anything else that returned content is contamination; a call that failed is clean only
 * when its error is one of the tool's own forms and agrees with the registered packet (failedToolConformity). A Grep or
 * Glob must search a registered file or directory, and its result must name no other
 * file below the packet; every text line of a Grep content result must show a line of a registered file
 * (grepContentDifferences; the result text is what reached the author). So material placed in the packet for
 * a while (a file added, or replaced and restored before the audit) shows here, from the transcript, even when
 * the packet is intact again. The count and file-list modes of Grep show no text of a file, only counts and
 * names; their names are checked, their counts are not recomputed (that would need ripgrep's pattern dialect).
 * A shell call of the strict packet-read form is checked by shellReadConformity (its output against the registered
 * packet; a clean one also returns what it read, for the channel difference packet_shell_read); one of the compound read-only
 * form returns what it touched, unverified (compoundRead, for the channel difference packet_shell_read_unverified).
 * options.cwd: the author's working directory (its transcript's cwd), for paths a tool shows relative to it; options.transcriptFile:
 * the author's transcript (its session holds the files of saved results); options.files: the registered names as written (the
 * packet manifest's), for the compound form. A failed call is judged by failedToolConformity.
 */
export function packetUseConformity(use, result, packetDir, registered, { cwd = null, transcriptFile = null, files = null } = {}) {
  if (SHELL_TOOLS.has(use.name)) return shellReadConformity(use, result, packetDir, registered, { transcriptFile, files });
  const input = use.input && typeof use.input === "object" ? use.input : {};
  if (result?.isError) return failedToolConformity(use, result, packetDir, registered, cwd);
  const requestedPath = use.name === "Read" ? input.file_path : input.path;
  if (["Read", "Grep", "Glob"].includes(use.name) && typeof requestedPath === "string"
    && !exactPacketPath(packetDir, requestedPath, registered, files))
    return { clean: false, reason: `${use.name} of ${JSON.stringify(requestedPath)}, which is not a ${use.name === "Read" ? "file" : "directory or file"} of the registered packet with exactly matching case` };
  const searched = () => {
    const contentMode = use.name === "Grep" && Boolean(result) && (input.output_mode ?? result.structured?.mode) === "content";
    const unknown = unregisteredNames([result?.text ?? "", ...strings(result?.structured ?? null)], packetDir, registered, cwd, { contextLines: contentMode, files });
    if (unknown.length) return { clean: false, reason: `the ${use.name} result names ${unknown.map(item => JSON.stringify(item)).join(", ")} in the packet, which are not registered files: the packet held other files when it was searched` };
    if (!contentMode) return { clean: true };
    const differing = grepContentDifferences({ resultText: result.text, input, packetDir, registered, cwd, transcriptFile, toolUseId: use.id ?? null, files });
    if (!differing.length) return { clean: true };
    const byFile = new Map();
    for (const item of differing) { const key = item.file ?? ""; if (!byFile.has(key)) byFile.set(key, []); byFile.get(key).push(item); }
    const parts = [...byFile].map(([file, items]) => {
      if (!file) return `${items.length} line(s) that are not lines of a registered file (result line(s) ${ranges(items.map(item => item.resultLine)).join(", ")})`;
      const numbers = [...new Set(items.filter(item => item.line !== null).map(item => item.line))].sort((a, b) => a - b);
      const unnumbered = items.filter(item => item.line === null).length;
      return [numbers.length ? `${file} at line(s) ${ranges(numbers).join(", ")}` : "", unnumbered ? `${numbers.length ? "and " : `${file}: `}${unnumbered} line(s) without a line number that are no line of it` : ""].filter(Boolean).join(" ");
    });
    return { clean: false, reason: `the Grep result shows text that is not the registered content of the packet: ${parts.join("; ")}: the file was not as registered when it was searched` };
  };
  if (use.name === "Read") {
    const name = packetName(packetDir, input.file_path);
    if (!registered.has(name)) {
      if (PACKET_DIRECTORIES.has(name) && result) return searched();
      return { clean: false, reason: `Read of ${JSON.stringify(input.file_path)}, which is not a file of the registered packet${result ? "" : " (no result recorded)"}` };
    }
    const text = registered.get(name);
    if (!result || text === null) return { clean: true };
    // v16 (H3): a whole-result notice is judged by what it says; numbered lines are compared (differences: registered_packet, as before);
    // a line without a number, or a repeated line that only repeats the registered line, is text of a form the audit does not compare
    // (unverifiable_tool_result; the reason gives counts, result lines and a sha256, never the text).
    const shape = readResultShape(result.text);
    if (shape.annotation) return readNoticeConformity(shape.annotation, input, name, text);
    const differing = readDifferences(result.text, text);
    if (differing.length) return { clean: false, reason: `the Read result of ${name} differs from its registered content at line(s) ${ranges(differing).join(", ")}: the file was not as registered when it was read` };
    if (shape.unnumbered.length || shape.duplicates.length) {
      const parts = [];
      if (shape.unnumbered.length) {
        const shown = String(result.text).split("\n");
        parts.push(`${shape.unnumbered.length} line(s) without a line number (result line(s) ${ranges(shape.unnumbered).join(", ")}; sha256 ${sha256(shape.unnumbered.map(index => shown[index - 1]).join("\n"))})`);
      }
      if (shape.duplicates.length) parts.push(`${shape.duplicates.length} repeated line number(s) (${ranges([...new Set(shape.duplicates.map(item => item.number))].sort((a, b) => a - b)).join(", ")}) whose text only repeats the registered line`);
      return { clean: false, rule: "unverifiable_tool_result", reason: `the Read result of ${name} shows ${parts.join(" and ")}: Claude Code's Read shows each line once, after its number, `
        + "or one of its whole-result notices, so text of another form could carry material" };
    }
    return { clean: true };
  }
  if (use.name === "Grep" || use.name === "Glob") {
    const name = packetName(packetDir, input.path);
    if (!PACKET_DIRECTORIES.has(name) && !registered.has(name))
      return { clean: false, reason: `${use.name} in ${JSON.stringify(input.path)}, which is not a directory or file of the registered packet` };
    return searched();
  }
  return { clean: true };
}

/** A tool's error text inside Claude Code's <tool_use_error> tags (the tags are not part of the form). */
const TOOL_USE_ERROR = /^<tool_use_error>([\s\S]*)<\/tool_use_error>$/;
const INPUT_VALIDATION_LINE = /^(?:An unexpected parameter `[^`\n]+` was provided|The parameter `[^`\n]+` type is expected as `[^`\n]+` but provided as `[^`\n]+`|The required parameter `[^`\n]+` is missing)$/;
/** A text as a literal part of a regular expression. */
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The sentence after which both "too large" forms of Read end (every build seen). */
export const READ_TOO_LARGE_TAIL = "Use offset and limit parameters to read specific portions of the file, or search for specific content instead of reading the whole file.";
/**
 * Audit rules v16 (H1): the sentence Claude Code 2.1.299 to 2.1.309 append to either "too large" form of Read (the error sweep of 2026-10-29:
 * 16 token forms and 2 size forms with it, among them run-15-blind's req-0015; the dash is U+2014).
 */
export const READ_ALLOW_LARGE_SENTENCE = " To read it anyway, up to what still fits in your context, call Read again with allow_large: true \u2014 only if you genuinely need all of it or the user asked for the whole file.";
const READ_TOO_LARGE_END = `${escapeRegExp(READ_TOO_LARGE_TAIL)}(${escapeRegExp(READ_ALLOW_LARGE_SENTENCE)})?$`;
const READ_TOO_LARGE_TOKENS = new RegExp(`^File content \\((\\d+) tokens\\) exceeds maximum allowed tokens \\(\\d+\\)\\. ${READ_TOO_LARGE_END}`);
const READ_TOO_LARGE_SIZE = new RegExp(`^File content \\((\\d+(?:\\.\\d+)?(?:KB|MB|bytes))\\) exceeds maximum allowed size \\((\\d+(?:\\.\\d+)?)(KB|MB|bytes)\\)\\. ${READ_TOO_LARGE_END}`);

/**
 * Audit rules v16 (H1): the error lines of ripgrep's regex parse error that the Grep form pattern_rejected admits, each exactly as the ripgrep
 * 14.1.1 embedded in Claude Code 2.1.309 printed it for a pattern made to fail so (output/lightweight-impl/M287/harness/h1-rg-errors.json:
 * the pattern, ripgrep's whole standard error and exit code 2 of each; the texts of the regex-syntax error kinds). Only texts observed are here:
 * kinds the probes could not raise through Claude Code's call (an end of pattern inside a flag group or a group name, which ripgrep's "(?:…)"
 * wrapper always closes; the capture-group limit; invalid UTF-8, which ripgrep allows) stay unrecognized. Never a free text: an error line of
 * any other text, or one more line, is not this form.
 */
export const RG_REGEX_PARSE_ERRORS = Object.freeze([
  "unclosed group", "unopened group", "look-around, including look-ahead and look-behind, is not supported", "backreferences are not supported",
  "unrecognized escape sequence", "incomplete escape sequence, reached end of pattern prematurely", "repetition operator missing expression",
  "unclosed counted repetition", "repetition quantifier expects a valid decimal", "invalid repetition count range, the start must be <= the end",
  "decimal literal invalid", "unclosed character class", "invalid character class range, the start must be <= the end", "invalid range boundary, must be a literal",
  "invalid escape sequence found in character class", "hexadecimal literal empty", "invalid hexadecimal digit", "hexadecimal literal is not a Unicode scalar value",
  "Unicode property not found", "Unicode property value not found", "Unicode not allowed here", "unrecognized flag", "duplicate flag", "flag negation operator repeated",
  "dangling flag negation operator", "empty capture group name", "invalid capture group character", "duplicate capture group name",
  "exceed the maximum number of nested parentheses/brackets (250)", "special word boundary assertion is either unclosed or contains an invalid character",
  "unrecognized special word boundary assertion, valid choices are: start, end, start-half or end-half",
]);
/** The errors after which ripgrep adds its PCRE2 hint (observed after exactly these two; never after another). */
export const RG_PCRE2_HINT_ERRORS = Object.freeze(["look-around, including look-ahead and look-behind, is not supported", "backreferences are not supported"]);
export const RG_PCRE2_HINT = "\n\nConsider enabling PCRE2 with the --pcre2 flag, which can handle backreferences\nand look-around.";
/**
 * Audit rules v16 (H1): Grep's text when ripgrep rejected the call's pattern before it searched (Claude Code 2.1.284 to 2.1.309: the fixed
 * sentence, then ripgrep's standard error, trimmed). ripgrep shows the pattern inside its "(?:…)" wrapper on one line indented by four
 * spaces, then a line of carets under the parts the error names (two groups for an error with a second place), then "error: " and the
 * error; groups: the pattern, the carets (their columns), the error, the PCRE2 hint. toolErrorForm adds what a regular expression cannot say.
 */
const GREP_PATTERN_REJECTED = new RegExp("^Search failed \u2014 ripgrep rejected the pattern, glob, or file type without searching:\\nrg: regex parse error:\\n {4}\\(\\?:([^\\n]*)\\)\\n {4}((?: *\\^+)+)\\n"
  + `error: (${RG_REGEX_PARSE_ERRORS.map(escapeRegExp).join("|")})(${escapeRegExp(RG_PCRE2_HINT)})?$`);

/**
 * The own error forms of Read, Grep and Glob (read 2026-09-26 in every error result of these tools in the transcripts under
 * C:\Users\userx\.claude\projects, with or without <tool_use_error> tags): Read "File does not exist. Note: your current
 * working directory is <cwd>." (and " Did you mean <name>?"), "EISDIR: illegal operation on a directory, read '<path>'",
 * "File content (<N> tokens) exceeds maximum allowed tokens (<N>). Use offset and limit ..." and "File content (<size>)
 * exceeds maximum allowed size (<size>). ..."; Grep "Path does not exist: <path>. Note: ..." (the path may be quoted); Glob
 * "Directory does not exist: <path>. Note: ..."; and each tool's "InputValidationError: <tool> failed due to the following
 * issue(s):" with its parameter lines. The path must be the call's own and the working directory the transcript's (when it
 * records one): the form then carries no text of any file. Audit rules v16 (H1, the error sweep of 2026-10-29 over the same
 * transcripts and the blind runs' chained copies): both "too large" forms may end with READ_ALLOW_LARGE_SENTENCE; the EISDIR path
 * is compared without trailing separators; Grep's GREP_PATTERN_REJECTED (pattern_rejected) under the conditions written there.
 * Returns { kind, suggestion?, tokens?, size?, allowLargeSentence?, trailingSeparator?, error?, pcre2Hint? } or null.
 */
export function toolErrorForm(use, text, { cwd = null } = {}) {
  const input = use.input && typeof use.input === "object" ? use.input : {};
  const value = TOOL_USE_ERROR.exec(String(text ?? ""))?.[1] ?? String(text ?? "");
  const own = typeof (use.name === "Read" ? input.file_path : input.path) === "string" ? (use.name === "Read" ? input.file_path : input.path) : null;
  const sameCwd = shown => !cwd || searchForm(shown) === searchForm(cwd);
  const ownPath = shown => own !== null && [own, pathsOf(own).resolve(own)].some(item => searchForm(item) === searchForm(shown));
  const validation = new RegExp(`^InputValidationError: ${use.name} failed due to the following issues?:\\n([\\s\\S]+)$`).exec(value);
  if (validation && validation[1].split("\n").every(line => INPUT_VALIDATION_LINE.test(line))) return { kind: "input_validation" };
  let match;
  if (use.name === "Read") {
    if ((match = /^File does not exist\. Note: your current working directory is ([^\n]+?)\.(?: Did you mean ([^\n?]+)\?)?$/.exec(value)) && sameCwd(match[1]))
      return { kind: "not_found", suggestion: match[2]?.trim() ?? null };
    // v16 (H1): the path compared without its trailing separators (2.1.308 showed "a04\\\" for the call's "a04\"); a root keeps its own.
    if ((match = /^EISDIR: illegal operation on a directory, read '([^'\n]*)'$/.exec(value))) {
      const shown = match[1].replace(/(?<=[^\\/:])[\\/]+$/, "");
      if (ownPath(shown)) return { kind: "is_directory", ...(shown !== match[1] ? { trailingSeparator: true } : {}) };
    }
    // v16 (H1): either form may end with 2.1.299+'s sentence on allow_large, whole and once.
    if ((match = READ_TOO_LARGE_TOKENS.exec(value))) return { kind: "too_large", tokens: Number(match[1]), allowLargeSentence: match[2] !== undefined };
    if ((match = READ_TOO_LARGE_SIZE.exec(value)))
      return { kind: "too_large", size: match[1], limitBytes: Number(match[2]) * (match[3] === "MB" ? 1024 * 1024 : match[3] === "KB" ? 1024 : 1), allowLargeSentence: match[4] !== undefined };
  }
  if (use.name === "Grep" && (match = /^Path does not exist: ("?)([^"\n]+)\1\. Note: your current working directory is ([^\n]+?)\.$/.exec(value)) && ownPath(match[2]) && sameCwd(match[3]))
    return { kind: "not_found" };
  if (use.name === "Grep" && (match = GREP_PATTERN_REJECTED.exec(value))) {
    // v16 (H1): ripgrep refused the call's own pattern before it searched anything. The pattern line must be the call's pattern exactly (a
    // string without a line break: ripgrep shows a pattern of several lines in another layout), and every caret must lie within that line, at
    // most one place past its end (the end of the pattern, where an escape or a class was left open), counted in code points as ripgrep does.
    const pattern = typeof input.pattern === "string" && !input.pattern.includes("\n") ? input.pattern : null;
    const width = pattern === null ? -1 : [...`(?:${pattern})`].length;
    const carets = [...match[2]].flatMap((char, index) => (char === "^" ? [index] : []));
    const hintAllowed = RG_PCRE2_HINT_ERRORS.includes(match[3]);
    if (pattern !== null && match[1] === pattern && carets.length && carets.every(index => index <= width) && (match[4] === undefined || hintAllowed))
      return { kind: "pattern_rejected", error: match[3], pcre2Hint: match[4] !== undefined };
  }
  if (use.name === "Glob" && (match = /^Directory does not exist: ([^\n]+)\. Note: your current working directory is ([^\n]+?)\.$/.exec(value)) && ownPath(match[1]) && sameCwd(match[2]))
    return { kind: "not_found" };
  return null;
}

/**
 * A failed Read, Grep or Glob inside the packet. Clean only when the error says nothing the registered packet contradicts:
 * the call's input was invalid, or ripgrep rejected the call's own pattern before searching (v16); a name the packet does not register was not found (and the Read tool's "Did you mean"
 * suggestion, if any, is a registered name); a registered directory was read as a file; a registered file was too large for
 * the Read tool. An error that shows the packet was not as registered (a registered file or directory missing, a registered
 * file that is a directory or too large for its registered size, an unregistered file or directory that exists, a
 * suggestion of an unregistered name) is contamination (registered_packet). A denial or a hook's text (the user or the
 * operator's configuration, OPERATOR_TOOL_RESULTS) is operator input, counted by the audit (tool_result_operator_input);
 * here it is { clean: true, operatorInput: true }. Any other text is contamination (unverifiable_tool_error): an error
 * result's text is not compared with the registered packet, so text of another form could carry anything.
 */
function failedToolConformity(use, result, packetDir, registered, cwd) {
  const input = use.input && typeof use.input === "object" ? use.input : {};
  const text = String(result.text ?? "");
  if (operatorToolResultKind(text)) return { clean: true, operatorInput: true };
  const target = use.name === "Read" ? input.file_path : input.path;
  const name = typeof target === "string" && target ? packetName(packetDir, target) : "";
  const shownName = JSON.stringify(name || "the packet itself");
  const form = toolErrorForm(use, text, { cwd });
  if (!form) return { clean: false, rule: "unverifiable_tool_error", reason: `the ${use.name} of ${shownName} failed with a text that is not one of the tool's own error forms (a missing file or path, a directory, a file too large, invalid input), a denial or a hook's text: an error result is not compared with the registered packet, so text of another form could carry material` };
  const differs = what => ({ clean: false, rule: "registered_packet", reason: `the ${use.name} of ${shownName} failed: ${what}: the packet was not as registered when it was read` });
  const file = registered.has(name), directory = PACKET_DIRECTORIES.has(name);
  // v16 (H1): ripgrep refused the call's own pattern before it searched: the text says nothing of the packet, like an input error.
  if (form.kind === "input_validation" || form.kind === "pattern_rejected") return { clean: true };
  if (form.kind === "not_found") {
    if (file || directory) return differs(`the registered ${file ? "file" : "directory"} did not exist`);
    if (form.suggestion) {
      const names = new Set([...registered.keys()].map(key => key.split("/").at(-1)).concat(["parts"]));
      if (!names.has(pathsOf(form.suggestion).basename(form.suggestion).toLowerCase())) return differs(`the tool suggested ${JSON.stringify(form.suggestion)}, a name the packet does not register`);
    }
    return { clean: true };
  }
  if (form.kind === "is_directory") return directory ? { clean: true } : differs(`${file ? "the registered file" : "a name the packet does not register"} was a directory`);
  if (form.kind === "too_large") {
    if (!file) return differs("a file the packet does not register existed (too large to read)");
    const text = registered.get(name);
    if (text === null) return { clean: true };
    const bytes = Buffer.byteLength(text, "utf8");
    // A token is at least one byte; a size limit is exceeded only by a larger file.
    const fits = form.tokens !== undefined ? form.tokens <= bytes : bytes > form.limitBytes;
    return fits ? { clean: true } : differs(`the tool reported ${form.tokens !== undefined ? `${form.tokens} tokens` : form.size} for the registered file of ${bytes} bytes`);
  }
  return { clean: false, rule: "unverifiable_tool_error", reason: `the ${use.name} of ${shownName} failed with an error the audit does not read` };
}

/**
 * An author's SubagentHandback call (M8.1): the channel through which Claude Code delivers the author's report to its caller,
 * not a tool that brings anything into the author's context, so it is not contamination when what came back is one of these:
 * no result (a call cut by the output limit, or not answered yet), Claude Code's delivery notice (HANDBACK_DELIVERED_RESULT), a
 * denial or a hook's text (operator input, counted by the audit as tool_result_operator_input), or the call's own input error
 * ("InputValidationError: SubagentHandback failed due to the following issue(s):" with the parameter lines, as the tools'
 * own error forms of Read, Grep and Glob), every line of which fits the call's input (M8.1 review, transcripts.mjs
 * handbackRefusedBeforeRun: a parameter it names is one the input has or lacks; the name in its backticks is free text, so one
 * that is not the author's own key came from elsewhere). Any other text reached the author unchecked: contamination
 * (unverifiable_tool_result for a result, unverifiable_tool_error for an error). Its input, the report, is searched for the canary
 * like every tool input.
 */
export function handbackUseConformity(use, result) {
  if (!result) return { clean: true, shown: "no_result" };
  const text = String(result.text ?? "").trim();
  if (result.isError !== true) return HANDBACK_DELIVERED_RESULT.test(text) ? { clean: true, shown: "delivered" }
    : { clean: false, rule: "unverifiable_tool_result", reason: `the ${HANDBACK_TOOL} call ${use.id} returned a text that is not Claude Code's delivery notice ("Report delivered to your caller."): it reached the author unchecked` };
  if (operatorToolResultKind(text)) return { clean: true, shown: "operator_input", operatorInput: true };
  if (handbackRefusedBeforeRun(use, result) === "input_validation") return { clean: true, shown: "input_validation" };
  return { clean: false, rule: "unverifiable_tool_error", reason: `the ${HANDBACK_TOOL} call ${use.id} failed with a text that is not the call's own input error (fitting its input), a denial or a hook's text: it reached the author unchecked` };
}

// ---- shell reads of the packet (owner decision D1 (b)) --------------------------------------------------------

/** What Claude Code shows for a shell command that printed nothing. */
const SHELL_NO_OUTPUT = /^\((?:Bash|PowerShell) completed with no output\)$/;
/** How an older Claude Code build cut a long shell output: its head and its tail around this note. */
const SHELL_CUT_MIDDLE = /\n\n\.\.\. \[(\d+) characters truncated\] \.\.\.\n\n/;
/** The flag letters whose output the audit reproduces (anything else is output it cannot check). */
const CAT_FLAGS = new Set([..."nbsETu"]);
const LS_FLAGS = new Set([..."aAl1FpRdrtSUXvcuhgoGnCxm"]);
const WC_FLAGS = new Set([..."lwmc"]);
const POWERSHELL_LS_SWITCHES = new Set(["name", "recurse", "force"]);
const POWERSHELL_CAT_SWITCHES = new Set(["raw"]);
/** The mode column of an `ls -l` line. */
const LONG_MODE = /^([-bcdlpsD])[-rwxsStTl]{9}[.+@]?$/;

const flagLetters = flags => flags.flatMap(flag => [...flag.slice(1)]);
const trimEnd = text => text.replace(/\s+$/, "");
/** Claude Code drops leading blank lines of a shell output (seen in a saved result's preview) and its trailing white space. */
const trimShown = text => trimEnd(text).replace(/^(?:[ \t\r]*\n)+/, "");
const multiset = items => items.map(item => item.toLowerCase()).sort().join("\n");

/**
 * The registered packet as a tree: directory ("" is the packet itself, "parts") -> its entries { name, directory, bytes }
 * (bytes null when the content could not be recomputed).
 */
function registeredTree(registered) {
  const tree = new Map([["", []]]);
  for (const [name, text] of registered) {
    const at = name.lastIndexOf("/");
    const directory = at < 0 ? "" : name.slice(0, at);
    if (!tree.has(directory)) {
      const parentAt = directory.lastIndexOf("/"), parent = parentAt < 0 ? "" : directory.slice(0, parentAt);
      if (!tree.has(parent)) tree.set(parent, []);
      tree.get(parent).push({ name: directory.slice(parentAt + 1), directory: true, bytes: null });
      tree.set(directory, []);
    }
    tree.get(directory).push({ name: name.slice(at + 1), directory: false, bytes: text === null ? null : Buffer.byteLength(text, "utf8") });
  }
  return tree;
}
/** The directories below a registered directory, recursively (packet-relative names). */
function subdirectories(tree, directory) {
  return tree.get(directory).filter(entry => entry.directory).flatMap(entry => {
    const name = directory ? `${directory}/${entry.name}` : entry.name;
    return [name, ...subdirectories(tree, name)];
  });
}

/**
 * What the author was shown of a shell command's standard output, as Claude Code records it: the whole output (its
 * trailing line break dropped; "(Bash completed with no output)" for none), the preview of a result saved to a file
 * (a prefix, whose last line may be cut), or an older build's head and tail around "[N characters truncated]". A
 * PowerShell result's CRLF line breaks are read as LF. { kind: "unknown", reason } for a saved result that cannot be Claude
 * Code's (persistedOutput: another form, a file not in the author's session or not of the name Claude Code gives a shell
 * result, a preview of another length).
 */
function shellShown(text, tool, transcriptFile = null) {
  let shown = String(text ?? "");
  if (tool === "PowerShell") shown = shown.replace(/\r\n?/g, "\n");
  if (SHELL_NO_OUTPUT.test(shown.trim())) return { kind: "whole", text: "" };
  const persisted = persistedOutput(shown, transcriptFile, { tool, rawText: String(text ?? "") });
  if (persisted?.unknown) return { kind: "unknown", reason: persisted.unknown };
  if (persisted) return { kind: "preview", text: persisted.preview, size: persisted.size };
  const cut = SHELL_CUT_MIDDLE.exec(shown);
  if (cut) return { kind: "ends", head: shown.slice(0, cut.index), tail: shown.slice(cut.index + cut[0].length), cut: Number(cut[1]) };
  return { kind: "whole", text: shown };
}
/** The forms of a command's whole output whose size Claude Code may have measured: as generated, without trailing white space, and for PowerShell with CRLF line breaks. */
function outputForms(expected, tool) {
  const forms = new Set([expected, trimEnd(expected)]);
  if (tool === "PowerShell") for (const form of [...forms]) forms.add(form.replace(/\n/g, "\r\n"));
  return [...forms];
}
/**
 * null when what was shown is the expected output (leading blank lines and trailing white space aside), else what differs. A
 * preview (a saved result) must be the head of the expected output, which must be larger than SHELL_INLINE_LIMIT_BYTES
 * (Claude Code shows a smaller output whole) and of the size the result reports; an older build's head and tail must be those
 * of the expected output, with the number of characters it says it cut in between.
 */
function textDifference(shown, expected, tool) {
  const full = trimShown(expected);
  if (shown.kind === "whole") return trimShown(shown.text) === full ? null : "shows text that is not";
  if (shown.kind === "preview") {
    if (!full.startsWith(trimShown(shown.text))) return "shows a saved-output preview that is not the head of";
    const sizes = outputForms(expected, tool).map(form => Buffer.byteLength(form, "utf8"));
    if (!sizes.some(bytes => bytes > SHELL_INLINE_LIMIT_BYTES))
      return `shows a saved-output preview, but Claude Code shows an output of at most ${SHELL_INLINE_LIMIT_BYTES} bytes whole, and ${Math.max(...sizes)} bytes is the size of`;
    if (!sizes.some(bytes => persistedSize(bytes) === shown.size)) return `shows a saved-output preview reporting ${shown.size}, which is not the size of`;
    return null;
  }
  const head = shown.head.replace(/^(?:[ \t\r]*\n)+/, ""), tail = trimEnd(shown.tail);
  if (!(full.length >= head.length + tail.length && full.startsWith(head) && full.endsWith(tail))) return "shows a head and a tail that are not those of";
  const lengths = new Set(outputForms(expected, tool).flatMap(form => [form.length, trimShown(form).length]));
  if (![shown.cut + shown.head.length + shown.tail.length, shown.cut + head.length + tail.length].some(length => lengths.has(length)))
    return `says ${shown.cut} characters were cut between its head and tail, which does not fit the length of`;
  return null;
}

/** GNU cat's output of the texts with the flags n, b, s, E, T (u is ignored); null for another flag. */
function catText(texts, flags) {
  const letters = flagLetters(flags);
  if (letters.some(letter => !CAT_FLAGS.has(letter))) return null;
  const has = letter => letters.includes(letter);
  let out = "", number = 0, blankBefore = false;
  // cat reads its files as one stream: numbering and squeezing continue from one file into the next.
  for (const { content, terminator } of splitLines(texts.join(""))) {
    const blank = content === "" && terminator === "\n";
    if (has("s") && blank && blankBefore) continue;
    blankBefore = blank;
    let line = has("T") ? content.replace(/\t/g, "^I") : content;
    if (has("b") ? content !== "" : has("n")) { number += 1; line = `${String(number).padStart(6)}\t${line}`; }
    out += line + (terminator ? `${has("E") ? "$" : ""}\n` : "");
  }
  return out;
}

/** GNU head's or tail's options: -N, -nN, -cN, -q, -v (combined as in -qn5); null for any other. */
function headTailOptions(flags) {
  let unit = "lines", count = 10, headers = null;
  for (const flag of flags) {
    const body = flag.slice(1);
    if (/^\d+$/.test(body)) { unit = "lines"; count = Number(body); continue; }
    for (let index = 0; index < body.length; index += 1) {
      const letter = body[index];
      if (letter === "q") { headers = false; continue; }
      if (letter === "v") { headers = true; continue; }
      if (letter !== "n" && letter !== "c") return null;
      const rest = body.slice(index + 1);
      if (!/^\d+$/.test(rest)) return null;
      unit = letter === "n" ? "lines" : "bytes";
      count = Number(rest);
      break;
    }
  }
  return { unit, count, headers };
}
/** GNU head's or tail's output of the files ({ operand, text }); null for options it does not reproduce. */
function headTailText(program, files, flags) {
  const options = headTailOptions(flags);
  if (!options) return null;
  const headers = options.headers ?? files.length > 1;
  const pieces = [];
  files.forEach((file, index) => {
    if (headers) pieces.push(Buffer.from(`${index ? "\n" : ""}==> ${file.operand} <==\n`, "utf8"));
    const bytes = Buffer.from(file.text, "utf8");
    if (options.unit === "bytes") pieces.push(program === "head" ? bytes.subarray(0, options.count) : bytes.subarray(Math.max(0, bytes.length - options.count)));
    else {
      const lines = splitLines(file.text);
      const kept = program === "head" ? lines.slice(0, options.count) : options.count === 0 ? [] : lines.slice(-options.count);
      pieces.push(Buffer.from(kept.map(line => line.content + line.terminator).join(""), "utf8"));
    }
  });
  // The output is one byte stream; a byte count can end inside a character, which is shown as U+FFFD.
  return Buffer.concat(pieces).toString("utf8");
}

/**
 * The counts wc may show for a text: lines (line breaks), bytes, and for words and characters each reading of a locale
 * (words split at ASCII or at Unicode white space; characters as code points, or as bytes in the C locale).
 */
function wcCounts(text) {
  const bytes = Buffer.byteLength(text, "utf8");
  const words = pattern => text.split(pattern).filter(Boolean).length;
  return { l: [(text.match(/\n/g) ?? []).length], w: [words(/[ \t\n\v\f\r]+/), words(/\s+/u)], m: [[...text].length, bytes], c: [bytes] };
}
/** Whether wc's output shows the registered counts of its operands (and their total), each named as the command named it. */
function wcConformity(shown, files, flags, packetDir) {
  const letters = flagLetters(flags);
  const unknown = letters.filter(letter => !WC_FLAGS.has(letter));
  if (unknown.length) return { unverifiable: `the flag(s) ${unknown.join("")} are not reproduced` };
  if (shown.kind !== "whole") return { unverifiable: "the counts were shown cut" };
  const fields = letters.length ? ["l", "w", "m", "c"].filter(field => letters.includes(field)) : ["l", "w", "c"];
  const rows = files.map(file => ({ name: file.name, counts: wcCounts(file.text) }));
  if (files.length > 1) rows.push({ name: null, counts: Object.fromEntries(["l", "w", "m", "c"].map(field => [field, rows[0].counts[field].map((_, k) => rows.reduce((sum, row) => sum + row.counts[field][k], 0))])) });
  const lines = trimEnd(shown.text).split("\n").filter(line => line.trim() !== "");
  if (lines.length !== rows.length) return { differs: `shows ${lines.length} line(s) of counts, not ${rows.length}` };
  const pattern = new RegExp(`^\\s*${fields.map(() => "(\\d+)").join("\\s+")}\\s+(.+)$`);
  for (const [index, line] of lines.entries()) {
    const match = pattern.exec(line), row = rows[index];
    if (!match) return { unverifiable: `a line of an unknown form: ${JSON.stringify(line)}` };
    const shownName = match[fields.length + 1];
    const where = shellPath(shownName.replace(/^'(.*)'$/, "$1"), packetDir);
    const named = row.name === null ? shownName === "total" : Boolean(where) && within(packetDir, where) && packetName(packetDir, where) === row.name;
    if (!named) return { differs: `names ${JSON.stringify(shownName)} where the counts of ${row.name ?? "the total"} belong` };
    const wrong = fields.filter((field, k) => !row.counts[field].includes(Number(match[k + 1])));
    if (wrong.length) return { differs: `shows counts (${wrong.join(", ")}) that are not those of the registered ${row.name ?? "files"}` };
  }
  return { ok: true, check: "counts" };
}

/** One line of `ls -l` (also -g, -o, -n, -h): the type letter, the size and the name; null for another form. */
function longListingEntry(line) {
  const tokens = [...line.matchAll(/\S+/g)].map(match => ({ text: match[0], end: match.index + match[0].length }));
  const mode = tokens.length ? LONG_MODE.exec(tokens[0].text) : null;
  if (!mode) return null;
  // The date is "<month> <day> <time or year>"; the size stands before it and the name after it.
  for (let index = 2; index + 3 < tokens.length; index += 1) {
    if (/^\d{1,2}$/.test(tokens[index + 1].text) && /^(?:\d{1,2}:\d{2}|\d{4})$/.test(tokens[index + 2].text) && /^\d+(?:[.,]\d+)?[KMGTPEZY]?$/.test(tokens[index - 1].text))
      return { type: mode[1], size: tokens[index - 1].text, name: line.slice(tokens[index + 2].end + 1) };
  }
  return null;
}
/** Whether a listed entry agrees with its registered entry: a directory, or a regular file of the registered size (sizes not human-readable). */
function entryAgrees(entry, registered, human) {
  if (entry.type === null) return true;
  if (registered.directory) return entry.type === "d";
  return entry.type === "-" && (human || registered.bytes === null || entry.size === String(registered.bytes));
}

/**
 * Whether GNU ls's output lists exactly the registered packet: for each directory it lists (an operand, or below it with
 * -R), the names of its registered entries (with . and .. under -a; a "/" after each directory under -F or -p), in long
 * format each with its type and, unless -h, a file's registered size; for file operands (and directories under -d)
 * each operand as the command named it. Order is not compared (it depends on the sort flags and the locale).
 */
function lsConformity(shown, targets, flags, tree, packetDir) {
  const letters = flagLetters(flags);
  const unknown = letters.filter(letter => !LS_FLAGS.has(letter));
  if (unknown.length) return { unverifiable: `the flag(s) ${unknown.join("")} are not reproduced` };
  if (shown.kind !== "whole") return { unverifiable: "the listing was shown cut" };
  let dots = false, format = "lines", indicator = false, human = false, asFiles = false, recursive = false;
  for (const letter of letters) {
    if (letter === "a") dots = true;
    else if (letter === "A") dots = false;
    else if ("lgon".includes(letter)) format = "long";
    else if (letter === "1") { if (format !== "long") format = "lines"; }
    else if ("Cx".includes(letter)) format = "lines";
    else if (letter === "m") format = "commas";
    else if ("Fp".includes(letter)) indicator = true;
    else if (letter === "h") human = true;
    else if (letter === "d") asFiles = true;
    else if (letter === "R") recursive = true;
  }
  if (asFiles) recursive = false;
  const fileTargets = targets.filter(target => asFiles || !tree.has(target.name));
  const directoryTargets = targets.filter(target => !asFiles && tree.has(target.name));
  const expectedDirectories = directoryTargets.flatMap(target => [target.name, ...(recursive ? subdirectories(tree, target.name) : [])]);
  const headed = recursive || targets.length > 1;
  const operandsGroup = { directory: null, entries: [] };
  const groups = [headed || directoryTargets.length === 0 ? operandsGroup : { directory: directoryTargets[0].name, entries: [] }];
  for (const line of shown.text.split("\n")) {
    if (!line.trim()) continue;
    if (format === "long" && /^total \S+$/.test(line)) continue;
    const heading = headed ? /^(.+):$/.exec(line) : null;
    if (heading) {
      const where = shellPath(heading[1].replace(/^'(.*)'$/, "$1"), packetDir);
      const name = where && within(packetDir, where) ? packetName(packetDir, where) : null;
      if (name === null || !tree.has(name)) return { differs: `has the heading ${JSON.stringify(line)}, which is not a registered directory of the packet` };
      groups.push({ directory: name, entries: [] });
      continue;
    }
    const group = groups.at(-1);
    if (format === "long") {
      const entry = longListingEntry(line);
      if (!entry) return { unverifiable: `a line of an unknown form: ${JSON.stringify(line)}` };
      group.entries.push(entry);
    } else for (const name of line.split(format === "commas" ? /,\s*|\s+/ : /\s+/).filter(Boolean)) group.entries.push({ type: null, size: null, name });
  }
  // The operands that are files (and directories under -d), each shown as the command named it.
  const shownOperands = [];
  for (const entry of (groups.find(group => group.directory === null) ?? operandsGroup).entries) {
    const where = shellPath(entry.name.replace(/^'(.*)'$/, "$1"), packetDir);
    const name = where && within(packetDir, where) ? packetName(packetDir, where) : null;
    const registered = name === null ? null : name === "" ? { directory: true } : registeredEntry(tree, name);
    if (!registered) return { differs: `lists ${JSON.stringify(entry.name)}, which is not a registered file or directory of the packet` };
    if (!entryAgrees(entry, registered, human)) return { differs: `lists ${JSON.stringify(entry.name)} as a ${entry.type === "d" ? "directory" : `file of ${entry.size} bytes`}, which is not how it is registered` };
    shownOperands.push(name);
  }
  if (multiset(shownOperands) !== multiset(fileTargets.map(target => target.name)))
    return { differs: `lists the operand(s) ${JSON.stringify(shownOperands)}, not ${JSON.stringify(fileTargets.map(target => target.name))}` };
  const listed = groups.filter(group => group.directory !== null);
  if (multiset(listed.map(group => group.directory)) !== multiset(expectedDirectories))
    return { differs: `lists the director(ies) ${JSON.stringify(listed.map(group => group.directory))}, not ${JSON.stringify(expectedDirectories)}` };
  for (const group of listed) {
    const children = [...tree.get(group.directory), ...(dots ? [{ name: ".", directory: true, bytes: null }, { name: "..", directory: true, bytes: null }] : [])];
    const shownName = child => child.name + (indicator && child.directory ? "/" : "");
    const where = group.directory || "the packet";
    if (multiset(group.entries.map(entry => entry.name)) !== multiset(children.map(shownName)))
      return { differs: `lists ${JSON.stringify(group.entries.map(entry => entry.name))} in ${where}, not its registered entries ${JSON.stringify(children.map(shownName))}` };
    for (const entry of group.entries) {
      const child = children.find(item => shownName(item).toLowerCase() === entry.name.toLowerCase());
      if (!entryAgrees(entry, child, human))
        return { differs: `lists ${JSON.stringify(entry.name)} in ${where} as a ${entry.type === "d" ? "directory" : `file of ${entry.size} bytes`}, which is not how it is registered` };
    }
  }
  return { ok: true, check: "listing" };
}
/** The registered entry of a packet-relative name, or null. */
function registeredEntry(tree, name) {
  const at = name.lastIndexOf("/");
  return tree.get(at < 0 ? "" : name.slice(0, at))?.find(entry => entry.name === name.slice(at + 1)) ?? null;
}

/** Whether PowerShell's Get-Content (cat; -Raw allowed) of one registered file shows its registered text. */
function powerShellContentConformity(shown, files, flags) {
  const switches = flags.map(flag => flag.slice(1).toLowerCase());
  if (switches.some(item => !POWERSHELL_CAT_SWITCHES.has(item))) return { unverifiable: `the switch(es) ${flags.join(" ")} are not reproduced` };
  if (files.length !== 1) return { unverifiable: "Get-Content takes one path here (more are a PowerShell error)" };
  const why = textDifference(shown, files[0].text.replace(/\r\n?/g, "\n"), "PowerShell");
  return why === null ? { ok: true, check: "text" }
    : { differs: `${why} the registered content of ${files[0].name} (PowerShell 5.1 reads a UTF-8 file without a byte-order mark in the system code page, so a file with non-ASCII text shows other characters)` };
}

/**
 * Whether PowerShell's Get-ChildItem (ls; -Name, -Recurse, -Force allowed) of one registered directory lists exactly its
 * registered entries: in the table form each section ("<Directory>: <path>", in the host's language) with the mode
 * ("d" for a directory, no reparse point) and, for a file, its registered length; with -Name the names (below the
 * directory with -Recurse, as relative paths).
 */
function powerShellListingConformity(shown, targets, flags, tree, packetDir, registered, writtenNames) {
  const switches = flags.map(flag => flag.slice(1).toLowerCase());
  if (switches.some(item => !POWERSHELL_LS_SWITCHES.has(item))) return { unverifiable: `the switch(es) ${flags.join(" ")} are not reproduced` };
  if (targets.length !== 1 || !tree.has(targets[0].name)) return { unverifiable: "Get-ChildItem of one registered directory is reproduced, not of files or of several paths" };
  if (shown.kind !== "whole") return { unverifiable: "the listing was shown cut" };
  const top = targets[0].name, recursive = switches.includes("recurse");
  const directories = [top, ...(recursive ? subdirectories(tree, top) : [])];
  if (switches.includes("name")) {
    const expected = directories.flatMap(directory => tree.get(directory).map(entry => {
      const below = directory === top ? "" : `${directory.slice(top ? top.length + 1 : 0)}/`;
      return `${below}${entry.name}`;
    }));
    const listed = trimEnd(shown.text).split("\n").map(line => line.trim()).filter(Boolean).map(line => line.replace(/\\/g, "/"));
    return multiset(listed) === multiset(expected) ? { ok: true, check: "listing" } : { differs: `lists ${JSON.stringify(listed)}, not the registered entries ${JSON.stringify(expected)}` };
  }
  const groups = new Map();
  let group = null, columns = null;
  for (const raw of shown.text.split("\n")) {
    const line = trimEnd(raw);
    if (!line) continue;
    const heading = /^\s+\S[^:]*:\s+((?:[A-Za-z]:[\\/]|\/(?!\/)).*)$/.exec(line);
    if (heading) {
      const name = within(packetDir, heading[1]) && exactPacketPath(packetDir, heading[1], registered, writtenNames) ? packetName(packetDir, heading[1]) : null;
      if (name === null || !tree.has(name) || groups.has(name)) return { differs: `has the section ${JSON.stringify(line.trim())}, which is not a registered directory of the packet (or is shown twice)` };
      group = { entries: [] };
      groups.set(name, group);
      columns = null;
      continue;
    }
    if (/^Mode\s+LastWriteTime\s+Length\s+Name$/.test(line)) { columns = { lastWrite: line.indexOf("LastWriteTime") + 13, length: line.indexOf("Length") + 6, name: line.indexOf("Name") }; continue; }
    if (/^-+\s+-+\s+-+\s+-+$/.test(line)) continue;
    const mode = /^([darhsl-]{6})\s/.exec(line)?.[1];
    if (!group || !columns || !mode) return { unverifiable: `a line of an unknown form: ${JSON.stringify(line)}` };
    group.entries.push({ mode, name: line.slice(columns.name), length: line.slice(columns.lastWrite, columns.length).trim() });
  }
  if (multiset([...groups.keys()]) !== multiset(directories)) return { differs: `lists the director(ies) ${JSON.stringify([...groups.keys()])}, not ${JSON.stringify(directories)}` };
  for (const [directory, { entries }] of groups) {
    const registered = tree.get(directory);
    if (multiset(entries.map(entry => entry.name)) !== multiset(registered.map(entry => entry.name)))
      return { differs: `lists ${JSON.stringify(entries.map(entry => entry.name))} in ${directory || "the packet"}, not its registered entries ${JSON.stringify(registered.map(entry => entry.name))}` };
    for (const entry of entries) {
      const child = registered.find(item => item.name.toLowerCase() === entry.name.toLowerCase());
      const agrees = !entry.mode.includes("l") && (child.directory ? entry.mode.startsWith("d") && entry.length === ""
        : entry.mode.startsWith("-") && (child.bytes === null || entry.length === String(child.bytes)));
      if (!agrees) return { differs: `lists ${JSON.stringify(entry.name)} in ${directory || "the packet"} with mode ${entry.mode} and length ${JSON.stringify(entry.length)}, which is not how it is registered` };
    }
  }
  return { ok: true, check: "listing" };
}

/**
 * Whether a shell call (Bash, PowerShell) of the strict packet-read form kept to the registered packet (owner decision
 * D1 (b)): every operand is a registered file (for ls also a registered directory), and what its output shows, as the
 * transcript recorded it, is what the command prints for the registered packet: cat, head and tail the registered
 * text (flags n, b, s, E, T; -N, -nN, -cN, -q, -v), wc the registered counts, ls the registered names with, in long
 * format, their types and sizes; in PowerShell Get-Content the registered text and Get-ChildItem the registered
 * entries and lengths. Shell output is not a Read result, so this check stands in for the line-by-line comparison of
 * Read and Grep: a difference (the packet was not as registered, as with a file replaced and restored during the run),
 * a failed command, and output the audit cannot reproduce (another flag, an unknown line form, a cut listing) are all
 * contamination. A failed command has its own rule, shell_read_failed: its error text is not compared, and it may be a
 * packet that was not as registered, a denial or a hook, a time-out, or a command other than the plain read it looks like
 * (owner decision D1 (b), I2: stricter than a failed Read). Clean: { clean: true, read } with what was read and how it was
 * checked (for packet_shell_read). options.transcriptFile: the author's transcript (a saved result's file lies in its session).
 * A command that does not have the strict form is judged by the compound form instead (compoundShellReadConformity; owner
 * decision D1 (b′)); one that has it never is, so its output check is not given up for a command that shows other output.
 */
export function shellReadConformity(use, result, packetDir, registered, { transcriptFile = null, files: writtenNames = null } = {}) {
  const input = use.input && typeof use.input === "object" ? use.input : {};
  const tool = use.name, command = input.command;
  const form = strictPacketShellRead(command, packetDir, { tool });
  if (!form.eligible) return compoundShellReadConformity(use, result, packetDir, registered, { files: writtenNames, strictReason: form.reason });
  const { program, flags, operands } = form;
  const tree = registeredTree(registered);
  const targets = operands.map(operand => ({ operand, name: packetName(packetDir, shellPath(operand, packetDir)) }));
  for (const target of targets) {
    if (!exactPacketPath(packetDir, shellPath(target.operand, packetDir), registered, writtenNames)
      || !registered.has(target.name) && !(program === "ls" && tree.has(target.name)))
      return { clean: false, rule: "registered_packet", reason: `${tool} ${program} of ${JSON.stringify(target.operand)}, which is not a registered ${program === "ls" ? "file or directory" : "file"} of the packet` };
  }
  const read = { tool, command, program, flags, operands: targets.map(target => target.name) };
  if (!result) return { clean: true, read: { ...read, check: "none", shown: "no result recorded" } };
  if (result.isError) return { clean: false, rule: "shell_read_failed", reason: `the ${tool} ${program} of registered packet paths failed: an error result is not compared with the registered packet `
    + "(it may show a packet that was not as registered, a denial or a hook, a time-out, or a command other than the plain read it looks like), so a failed strict shell read is contamination (owner decision D1 (b); stricter than a failed Read)" };
  const files = targets.filter(target => registered.has(target.name)).map(target => ({ operand: target.operand, name: target.name, text: registered.get(target.name) }));
  if (files.some(file => file.text === null)) return { clean: true, read: { ...read, check: "none", shown: "the registered content could not be recomputed (see the finding registered_content_unavailable)" } };
  const shown = shellShown(result.text, tool, transcriptFile);
  let verdict;
  if (shown.kind === "unknown") verdict = { unverifiable: shown.reason };
  else if (tool === "PowerShell") verdict = program === "ls" ? powerShellListingConformity(shown, targets, flags, tree, packetDir, registered, writtenNames) : powerShellContentConformity(shown, files, flags);
  else if (program === "ls") verdict = lsConformity(shown, targets, flags, tree, packetDir);
  else if (program === "wc") verdict = wcConformity(shown, files, flags, packetDir);
  else {
    const expected = program === "cat" ? catText(files.map(file => file.text), flags) : headTailText(program, files, flags);
    const why = expected === null ? null : textDifference(shown, expected, tool);
    verdict = expected === null ? { unverifiable: `the flag(s) ${flags.join(" ")} are not reproduced` }
      : why === null ? { ok: true, check: "text" } : { differs: `${why} the registered content of ${files.map(file => file.name).join(", ")}` };
  }
  if (verdict.unverifiable) return { clean: false, rule: "unverifiable_shell_output", reason: `the ${tool} ${program} of packet paths shows output the audit cannot check against the registered packet (${verdict.unverifiable}); output that cannot be checked is contamination` };
  if (verdict.differs) return { clean: false, rule: "registered_packet", reason: `the ${tool} ${program} output ${verdict.differs}: the packet was not as registered when it was read` };
  return { clean: true, read: { ...read, check: verdict.check, shown: shown.kind } };
}

// ---- compound shell reads of the packet (owner decision D1 (b′), M9 step 0) -----------------------------------------

/**
 * The characters of a compound read in PowerShell: printable ASCII, the tab and the line break (a separator in both shells). A
 * carriage return, a non-breaking or other Unicode space, a typographic quote or any other character is read by the shells in
 * ways this reading does not follow (as for the strict form, PRINTABLE_ASCII): PowerShell takes the typographic quotes
 * U+2018-U+201E for quotes. In Bash the same holds outside single quotes; inside them Bash reads every character but ' literally
 * (bashTokens, singleQuotedProblem).
 */
const COMPOUND_TEXT = /^[\x20-\x7e\t\n]*$/;
/** The glob characters: Bash pathname expansion (outside quotes) and PowerShell wildcards (in -Path, quoted or not). */
const GLOB = new Set(["*", "?", "["]);
/** The working directory before a cd into the packet: the author's own, not known to be in the packet. */
const OUTSIDE = null;

/**
 * A word: its text, its quoted and unquoted spans, and whether an unquoted span has a glob character. A span may be the expansion
 * of a variable in double quotes (Bash, "$name"; { expansion: name }, whose text is not known: expanded, expansions), and
 * literalHead is the text before the first such span.
 */
function compoundWord(parts) {
  const first = parts.findIndex(part => part.expansion);
  return { kind: "word", text: parts.map(part => part.text).join(""), parts, quoted: parts.some(part => part.quoted), joined: parts.length > 1,
    globbed: parts.some(part => !part.quoted && [...part.text].some(character => GLOB.has(character))),
    expansions: parts.filter(part => part.expansion).map(part => part.expansion), expanded: first >= 0,
    literalHead: (first < 0 ? parts : parts.slice(0, first)).map(part => part.text).join("") };
}

/** Characters outside quotes that end a Bash command's reading: each is shell syntax the compound form does not allow. */
const BASH_REFUSED = new Map([
  ["\\", "a backslash outside quotes (an escape or a line continuation)"],
  ["$", "$ outside single quotes (a variable, an expansion or a substitution; only name=$(…) is read, see bashTokens)"],
  ["`", "` outside single quotes (a command substitution)"],
  ["(", "a parenthesis (a subshell, a substitution, a function or an extended glob; only <(…) and name=$(…) are read)"],
  [")", "a parenthesis (a subshell, a substitution, a function or an extended glob; only <(…) and name=$(…) are read)"],
  ["{", "a brace outside quotes (brace expansion or a command group)"],
  ["}", "a brace outside quotes (brace expansion or a command group)"],
  ["~", "~ outside quotes (tilde expansion)"],
  ["#", "# outside quotes (a comment)"],
  ["!", "! outside quotes (negation or history expansion)"],
]);
/** The refusal of a character other than printable ASCII, a tab or a line break outside single quotes (Bash) or anywhere (PowerShell). */
const NOT_PLAIN_OUTSIDE_SINGLE_QUOTES = "it has a character other than printable ASCII, a tab or a line break outside single quotes (a carriage return, a non-breaking or other "
  + "Unicode space, a typographic quote or any other character), which the shells do not read as this check does";
/** The refusal of every redirection but the allowed ones (bashTokens). */
const REDIRECTION_REFUSED = "it has a redirection other than 2>/dev/null, >/dev/null and >/dev/stdout (> or >> to a file, <, 2>&1 without >/dev/null or >/dev/stdout, "
  + "&>, >&2, here-documents, >(…) and the others are not allowed)";
/** The end of a word after a substitution, a redirection target or 2>&1: a blank, an operator, a line break or the ) of an enclosing substitution. */
const WORD_BOUNDARY = /^(?:$|[ \t\n;&|)])/;
/** A Bash variable name, as Bash reads one after $ (the longest run). */
const BASH_VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*/;
/**
 * The variables a compound read may assign (name=$(…)) and expand ("$name", "${name}"): a lower-case name beginning with a letter.
 * Bash's own variables and those the allowed programs read (PATH, IFS, CDPATH, HOME, LANG, LC_*, TMPDIR, POSIXLY_CORRECT, AWKPATH,
 * GREP_COLORS …) are upper case, but for histchars and auto_resume; Windows reads its environment without regard to case, so the lower-case forms of those, and the
 * prefixes lc_, bash, msys and gawk, are refused too.
 */
const PROTECTED_VARIABLES = new Set(["path", "pathext", "comspec", "systemroot", "windir", "tmp", "temp", "tmpdir", "home", "userprofile", "cdpath", "ifs", "lang", "language",
  "tz", "term", "shell", "shellopts", "bashopts", "env", "posixly_correct", "globignore", "awkpath", "awklibpath", "grep_options", "grep_color", "grep_colors", "columns",
  "lines", "ps4", "prompt_command", "cygwin", "oldpwd", "pwd", "optind", "optarg", "histfile", "inputrc", "mail", "mailpath", "fignore", "hostfile", "timeformat",
  "execignore", "funcnest", "histchars", "auto_resume"]);
const assignableVariable = name => /^[a-z][a-z0-9_]*$/.test(name) && !PROTECTED_VARIABLES.has(name) && !/^(?:lc_|bash|msys|gawk)/.test(name);
/**
 * Why the text of a single-quoted span is not read (null when it is): Bash reads every character but ' literally there, so any
 * character is allowed except a control character (but the tab and the line break: a carriage return, U+0080-U+009F) and an
 * unpaired surrogate (no character at all). A character other than ASCII directly before \ [ or ] is refused where the word is
 * finished (bashWordProblem).
 */
function singleQuotedProblem(text) {
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code === 0x09 || code === 0x0a) continue;
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) return "a control character inside single quotes (a carriage return, or another one the shells and programs read in their own ways)";
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = text.charCodeAt(at + 1);
      if (!(low >= 0xdc00 && low <= 0xdfff)) return "an unpaired surrogate inside single quotes";
      at += 1;
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) return "an unpaired surrogate inside single quotes";
  }
  return null;
}
/**
 * Why a finished Bash word is not read (null when it is): a character other than ASCII directly before \ [ or ]. In a double-byte
 * locale (GBK, Big5, Shift-JIS) the last byte of such a character and a following byte from 0x40 to 0x7E can be read as one
 * character, so awk or sed would not see the \ of an escape or the [ ] of a bracket expression where this reading does (Git
 * Bash's locale is C.UTF-8 on this machine, where they would; the rule does not rest on it).
 */
function bashWordProblem(word) {
  return /[\u0080-￿][\\[\]]/.test(word.text) ? "it has a character other than ASCII directly before \\, [ or ] (in a double-byte locale a program may read the two as one character)" : null;
}

/**
 * The tokens of a Bash command: words, the operators ; && || | and the line break, and the redirections allowed ({ kind: "redir",
 * fd, target }): 2>/dev/null; >/dev/null, >/dev/stdout and 1> to them; 2>&1 (target "dup", allowed only beside a redirection of
 * standard output: compoundStructure). A word is made of single-quoted spans (literal: any character but a control character or
 * an unpaired surrogate, singleQuotedProblem), double-quoted spans (literal, but for "$name" and "${name}" of a lower-case name,
 * which are expansions: compoundWord) and unquoted text; or it is a whole process substitution <(…) ({ procsub: tokens }) or the
 * whole assignment name=$(…) of a lower-case name ({ assignment: { name, tokens } }), whose command is read by the same rules
 * (nested: the reading ends at the ) that closes it, and returns its end). { error } for anything else: an unclosed quote or
 * substitution; ` or ! in double quotes, an escaping backslash there (before $ ` " \ or a line break), or $ other than a variable
 * there; a character other than printable ASCII, a tab or a line break outside single quotes; a character of BASH_REFUSED outside
 * quotes ($ unquoted, $(( and $( other than the whole value of an assignment among them); & alone (a background job, &>), |&, ;; ;
 * a substitution joined to other text; and every other redirection (> or >> to a file, <, <<, <<<, >(…), >&2, &>, 2>/dev/stdout,
 * a descriptor other than 1 and 2, or one quoted or joined to a word).
 */
function bashTokens(command, start = 0, nested = false) {
  const tokens = [];
  let parts = null, special = null;
  const add = (text, quoted, extra = null) => {
    parts ??= [];
    const last = parts.at(-1);
    if (!extra && !quoted && last && !last.quoted) last.text += text;
    else parts.push({ text, quoted, ...(extra ?? {}) });
  };
  const finish = () => {
    if (special) tokens.push({ kind: "word", text: "", parts: [], quoted: false, joined: false, globbed: false, expansions: [], expanded: false, literalHead: "", ...special });
    else if (parts) tokens.push(compoundWord(parts));
    parts = null;
    special = null;
  };
  const operator = op => { finish(); tokens.push({ kind: "op", op }); };
  const done = end => {
    finish();
    for (const token of tokens) {
      const problem = token.kind === "word" && token.parts.length ? bashWordProblem(token) : null;
      if (problem) return { error: problem };
    }
    return { tokens, end };
  };
  for (let index = start; index < command.length; index += 1) {
    const character = command[index], next = command[index + 1] ?? "";
    if (special && !WORD_BOUNDARY.test(command.slice(index))) return { error: "it has a substitution joined to other text in one word" };
    if (character === "'") {
      const end = command.indexOf("'", index + 1);
      if (end < 0) return { error: "it has an unclosed quote" };
      const text = command.slice(index + 1, end);
      const problem = singleQuotedProblem(text);
      if (problem) return { error: `it has ${problem}` };
      add(text, true);
      index = end;
      continue;
    }
    if (character === "\"") {
      let text = "", at = index + 1;
      const pieces = [];
      for (; at < command.length && command[at] !== "\""; at += 1) {
        const inner = command[at];
        if (!/[\x20-\x7e\t\n]/.test(inner)) return { error: NOT_PLAIN_OUTSIDE_SINGLE_QUOTES };
        if (inner === "`") return { error: "it has ` inside double quotes (an expansion or a substitution)" };
        if (inner === "!") return { error: "it has ! inside double quotes (history expansion)" };
        if (inner === "\\" && /[$`"\\\n]/.test(command[at + 1] ?? "")) return { error: "it has an escaping backslash inside double quotes" };
        if (inner === "$") {
          // Only "$name" and "${name}" of a lower-case name (assignableVariable): $( $(( ${…} with an operator, $1, $@, $? … are refused.
          const braced = command[at + 1] === "{";
          const name = BASH_VARIABLE.exec(command.slice(at + (braced ? 2 : 1)))?.[0] ?? null;
          const length = name === null ? 0 : (braced ? 3 : 1) + name.length;
          if (name === null || (braced && command[at + 2 + name.length] !== "}") || !assignableVariable(name))
            return { error: "it has $ inside double quotes (an expansion or a substitution other than \"$name\" or \"${name}\" of a lower-case variable the command assigns)" };
          if (text) pieces.push({ text });
          text = "";
          pieces.push({ expansion: name });
          at += length - 1;
          continue;
        }
        text += inner;
      }
      if (at >= command.length) return { error: "it has an unclosed quote" };
      if (text || !pieces.length) pieces.push({ text });
      for (const piece of pieces) {
        if (piece.expansion) add("", true, { expansion: piece.expansion });
        else add(piece.text, true);
      }
      index = at;
      continue;
    }
    if (!/[\x20-\x7e\t\n]/.test(character)) return { error: NOT_PLAIN_OUTSIDE_SINGLE_QUOTES };
    if (character === " " || character === "\t") { finish(); continue; }
    if (character === "\n") { operator("\n"); continue; }
    if (character === ";") {
      if (next === ";") return { error: "it has ;; (a case clause terminator)" };
      operator(";");
      continue;
    }
    if (character === "&") {
      if (next !== "&") return { error: "it has & (a command run in the background, or a redirection of both outputs)" };
      operator("&&");
      index += 1;
      continue;
    }
    if (character === "|") {
      if (next === "&") return { error: "it has |& (a pipe of standard error)" };
      operator(next === "|" ? "||" : "|");
      if (next === "|") index += 1;
      continue;
    }
    if (character === ")" && nested) return done(index);
    if (character === "$" && next === "(" && command[index + 2] !== "(") {
      // name=$(…): the word so far is exactly the unquoted text name= (Bash reads such a first word as an assignment).
      const head = parts?.length === 1 && !parts[0].quoted ? parts[0].text : null;
      const name = head && /^[A-Za-z_][A-Za-z0-9_]*=$/.test(head) ? head.slice(0, -1) : null;
      if (name === null) return { error: "it has $( other than as the whole value of an assignment name=$(…) (a command substitution elsewhere gives a word the audit cannot read)" };
      if (!assignableVariable(name)) return { error: `it assigns ${name}, which is not a lower-case variable the compound form may assign (Bash's own variables and those the programs read are upper case)` };
      const inner = bashTokens(command, index + 2, true);
      if (inner.error) return inner;
      parts = null;
      special = { assignment: { name, tokens: inner.tokens } };
      index = inner.end;
      continue;
    }
    if (character === "<") {
      // <(…) as a whole word only (a word may begin with it, or it may be joined to text before it: x<(…) is refused).
      if (next !== "(" || parts) return { error: REDIRECTION_REFUSED };
      const inner = bashTokens(command, index + 2, true);
      if (inner.error) return inner;
      special = { procsub: inner.tokens };
      index = inner.end;
      continue;
    }
    if (character === ">") {
      // The word before > is the descriptor only as exactly the unquoted 1 or 2 ("x2>" is a word, then an error: refused; "2 >"
      // redirects standard output and leaves the word 2).
      const descriptor = parts?.length === 1 && !parts[0].quoted && /^[12]$/.test(parts[0].text) ? parts[0].text : null;
      if (parts && descriptor === null) return { error: REDIRECTION_REFUSED };
      const rest = command.slice(index);
      const duplicate = descriptor === "2" ? /^>&1(?=$|[ \t\n;&|)])/.exec(rest) : null;
      const target = duplicate ? null : /^>[ \t]*\/dev\/(null|stdout)(?=$|[ \t\n;&|)])/.exec(rest);
      if (!duplicate && (!target || (descriptor === "2" && target[1] !== "null"))) return { error: REDIRECTION_REFUSED };
      parts = null;
      tokens.push({ kind: "redir", fd: descriptor === "2" ? 2 : 1, target: duplicate ? "dup" : target[1] });
      index += (duplicate ?? target)[0].length - 1;
      continue;
    }
    const refused = BASH_REFUSED.get(character);
    if (refused) return { error: `it has ${refused}` };
    add(character, false);
  }
  if (nested) return { error: "it has an unclosed substitution ($( or <( without its ))" };
  return done(command.length);
}

/** Characters outside quotes that end a PowerShell command's reading. */
const POWERSHELL_REFUSED = new Map([
  ["$", "$ (a variable, a subexpression or an expansion)"],
  ["`", "a backtick (PowerShell's escape and line continuation)"],
  ["@", "@ (splatting, an array or a here-string)"],
  ["(", "a parenthesis (a subexpression or a grouping)"],
  [")", "a parenthesis (a subexpression or a grouping)"],
  ["{", "a brace (a script block)"],
  ["}", "a brace (a script block)"],
  [",", "a comma (PowerShell's array operator: one word, several paths)"],
  ["#", "# (a comment)"],
  ["!", "! (the -not operator)"],
]);

/**
 * The tokens of a PowerShell command, as bashTokens: single quotes literal ('' in them refused), double quotes literal but
 * $ and ` refused (and a doubled quote), a character of POWERSHELL_REFUSED outside quotes refused, the operators ; && || |
 * and the line break (&& and || are PowerShell 7's; in Windows PowerShell 5.1 they are a parse error, so nothing runs), and
 * the one redirection allowed, 2>$null. & alone (the call operator; a background job in PowerShell 7) and every other
 * redirection are refused.
 */
function powerShellTokens(command) {
  const tokens = [];
  let parts = null;
  const add = (text, quoted) => {
    parts ??= [];
    const last = parts.at(-1);
    if (!quoted && last && !last.quoted) last.text += text;
    else parts.push({ text, quoted });
  };
  const finish = () => { if (parts) tokens.push(compoundWord(parts)); parts = null; };
  const operator = op => { finish(); tokens.push({ kind: "op", op }); };
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index], next = command[index + 1] ?? "";
    if (character === "'") {
      const end = command.indexOf("'", index + 1);
      if (end < 0) return { error: "it has an unclosed quote" };
      if (command[end + 1] === "'") return { error: "it has '' inside single quotes (PowerShell reads it as one quote)" };
      add(command.slice(index + 1, end), true);
      index = end;
      continue;
    }
    if (character === "\"") {
      let text = "", at = index + 1;
      for (; at < command.length && command[at] !== "\""; at += 1) {
        const inner = command[at];
        if (inner === "$" || inner === "`") return { error: `it has ${inner} inside double quotes (an expansion or an escape)` };
        text += inner;
      }
      if (at >= command.length) return { error: "it has an unclosed quote" };
      if (command[at + 1] === "\"") return { error: "it has a doubled quote inside double quotes (PowerShell reads it as one quote)" };
      add(text, true);
      index = at;
      continue;
    }
    if (character === " " || character === "\t") { finish(); continue; }
    if (character === "\n" || character === ";") { operator(character); continue; }
    if (character === "&") {
      if (next !== "&") return { error: "it has & (the call operator, or a background job)" };
      operator("&&");
      index += 1;
      continue;
    }
    if (character === "|") {
      operator(next === "|" ? "||" : "|");
      if (next === "|") index += 1;
      continue;
    }
    if (character === ">" || character === "<") {
      const descriptor = parts?.length === 1 && !parts[0].quoted && parts[0].text === "2";
      const target = character === ">" && descriptor ? /^>[ \t]*\$null(?=$|[ \t\n;&|])/i.exec(command.slice(index)) : null;
      if (!target) return { error: "it has a redirection other than 2>$null (> >> 2>&1 *> and the others are not allowed)" };
      parts = null;
      tokens.push({ kind: "redir", fd: 2, target: "null" });
      index += target[0].length - 1;
      continue;
    }
    const refused = POWERSHELL_REFUSED.get(character);
    if (refused) return { error: `it has ${refused}` };
    add(character, false);
  }
  finish();
  return { tokens };
}

/**
 * The commands of a token list: lists (separated by ; or a line break), each of pipelines joined by && or || (connector), each
 * of simple commands joined by |, each with its words and its redirections (bashTokens, powerShellTokens: 2>/dev/null or 2>$null,
 * and in Bash >/dev/null, >/dev/stdout and 2>&1). A line break after an operator, and an empty line, continue as in both shells.
 * { error } for a command missing where one is expected (a leading operator, two operators, a trailing && || or |), for a command
 * of redirections only, and for 2>&1 in a command that does not also redirect standard output to /dev/null or /dev/stdout.
 */
function compoundStructure(tokens) {
  const lists = [];
  let list = null, pipeline = null, command = null, pending = null;
  for (const token of tokens) {
    if (token.kind !== "op") {
      if (!command) {
        if (!pipeline) {
          if (!list) { list = []; lists.push(list); }
          pipeline = { connector: pending === "&&" || pending === "||" ? pending : null, commands: [] };
          list.push(pipeline);
        }
        command = { words: [], redirs: [] };
        pipeline.commands.push(command);
        pending = null;
      }
      if (token.kind === "word") command.words.push(token); else command.redirs.push(token);
      continue;
    }
    const { op } = token;
    if (op === "\n" && (pending || !command)) continue;
    if (!command) return { error: `it has ${op} where a command is expected` };
    const problem = commandRedirectionProblem(command);
    if (problem) return { error: problem };
    command = null;
    if (op === "|") { pending = "|"; continue; }
    pipeline = null;
    if (op === "&&" || op === "||") { pending = op; continue; }
    list = null;
  }
  if (pending) return { error: `it ends with ${pending}` };
  const problem = command ? commandRedirectionProblem(command) : null;
  if (problem) return { error: problem };
  if (!lists.length) return { error: "it has no command" };
  return { lists };
}

/** Why a simple command's redirections are not allowed together (null when they are): none without words; 2>&1 only beside >/dev/null or >/dev/stdout. */
function commandRedirectionProblem(command) {
  if (!command.words.length) return "it has a command of redirections only";
  if (command.redirs.some(redir => redir.target === "dup") && !command.redirs.some(redir => redir.fd === 1))
    return "it has a redirection other than 2>/dev/null, >/dev/null and >/dev/stdout (2>&1 is allowed only beside >/dev/null or >/dev/stdout in the same command)";
  return null;
}

/** The names packet.mjs writes in upper case; every other registered name is written as its registered (lower-case) key. */
const PACKET_NAME_CASE = new Map([["instruction.txt", "INSTRUCTION.txt"], ["index.txt", "INDEX.txt"]]);

/**
 * The registered packet as the compound form reads it: its files and directories by their names as written (files: the packet
 * manifest's names; without them, the registered keys, with the two names packet.mjs writes in upper case), each directory's
 * entries, the registered texts, and the packet directory's own path components (the drive first).
 */
function packetLayout(packetDir, registered, files) {
  const written = Array.isArray(files) && files.length ? files.map(name => String(name).replace(/\\/g, "/")).filter(name => registered.has(name.toLowerCase()))
    : [...registered.keys()].map(name => PACKET_NAME_CASE.get(name) ?? name);
  const directories = new Set([""]);
  for (const name of written) {
    const parts = name.split("/");
    for (let count = 1; count < parts.length; count += 1) directories.add(parts.slice(0, count).join("/"));
  }
  const children = new Map([...directories].map(directory => [directory, []]));
  for (const entry of [...written, ...[...directories].filter(Boolean)]) {
    const at = entry.lastIndexOf("/");
    children.get(at < 0 ? "" : entry.slice(0, at)).push({ name: entry.slice(at + 1), path: entry, directory: directories.has(entry) });
  }
  const windows = pathsOf(packetDir) === path.win32;
  const components = pathsOf(packetDir).resolve(packetDir).split(windows ? /[\\/]+/ : /\/+/).filter(Boolean);
  return { files: new Set(written), directories, children, texts: new Map(written.map(name => [name, registered.get(name.toLowerCase()) ?? null])),
    windows, root: windows ? components : ["/", ...components] };
}

/**
 * The characters of a path word, each with whether the shell may read it as a glob character (special): in Bash those outside
 * quotes; in PowerShell every character of a -Path (its wildcards apply to quoted text too), none of a -LiteralPath.
 */
function pathCharacters(word, { tool, literal = false }) {
  if (tool === "PowerShell") return [...word.text].map(c => ({ c, special: !literal }));
  return word.parts.flatMap(part => [...part.text].map(c => ({ c, special: !part.quoted })));
}
const isGlobCharacter = item => item.special && GLOB.has(item.c);

/** A regular expression for one path component with glob characters (* ? and a simple bracket expression), or null. */
function componentPattern(component) {
  let source = "";
  for (let index = 0; index < component.length; index += 1) {
    const item = component[index];
    if (!isGlobCharacter(item)) { source += item.c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"); continue; }
    if (item.c === "*") { source += "[^/]*"; continue; }
    if (item.c === "?") { source += "[^/]"; continue; }
    let end = index + 1;
    while (end < component.length && component[end].c !== "]") end += 1;
    const body = component.slice(index + 1, end);
    const text = body.map(each => each.c).join("");
    if (end >= component.length || !component[end].special || body.some(each => !each.special) || !/^[!^]?[A-Za-z0-9._-]+$/.test(text)) return null;
    source += `[${text.replace(/^[!^]/, "^")}]`;
    index = end;
  }
  return new RegExp(`^${source}$`);
}

/**
 * Where a path word leads, as the packet-relative names (as written) of the registered files and directories it names: an
 * absolute path (a drive path E:\x or E:/x, or in Bash the Git Bash form /e/x; in PowerShell /e/x is \e\x on the current
 * drive, refused) must begin with the packet directory's own components,
 * compared exactly (the drive letter in either case), and a relative one is resolved against the working directory, which must
 * be known to be in the packet (cwd: a registered directory, "" the packet itself; OUTSIDE before a cd into it). Below the
 * packet each component must be a registered name, compared exactly: a case variant, an 8.3 short name, a name with a trailing
 * dot or space, or a stream name (x:y) is not one, even where the file system would take it to a registered file. ".." is
 * refused wherever it would lead, "." is skipped, a doubled separator is refused, a trailing one is allowed after a directory.
 * A component with glob characters is matched against the registered entries of its directory; it must not begin with a dot
 * or a bracket (it could match . or ..) and must match at least one registered entry (else the shell passes it on, or it
 * matches a file the packet does not register). A UNC or device path (\\?\, //server), a path from the root of the drive
 * (\x), a drive-relative path (E:x), ~ and a path of the shell's own file system (/tmp, /dev) are refused (in Bash an unquoted
 * ~ never reaches here, and a quoted one is a name, not registered; in PowerShell a path beginning with ~, and a
 * provider-qualified path with ::, are refused by name). Returns { names } or { error }.
 */
function resolvePacketPath(characters, cwd, layout, tool) {
  const text = characters.map(item => item.c).join("");
  const shown = JSON.stringify(text);
  if (!text) return { error: "an empty path" };
  // A registered name is printable ASCII; a path with another character (in Bash, one inside single quotes) is not read.
  if (!/^[\x20-\x7e]*$/.test(text)) return { error: `${shown} has a character other than printable ASCII (no registered name has one)` };
  // PowerShell's own path forms, refused by name before anything else: ~ at the start is the home directory of the provider (in a
  // -Path and a -LiteralPath alike), and Provider::path (FileSystem::E:\x, Microsoft.PowerShell.Core\FileSystem::E:\x) names a provider.
  if (tool === "PowerShell" && text.startsWith("~")) return { error: `${shown} begins with ~ (in PowerShell, the home directory)` };
  if (tool === "PowerShell" && text.includes("::")) return { error: `${shown} is a provider-qualified path (Provider::path)` };
  const drive = /^([A-Za-z]):[\\/]/.exec(text), gitBash = layout.windows && tool === "Bash" ? /^\/([A-Za-z])(?=\/|$)/.exec(text) : null;
  let rest, absolute = false;
  if (drive || gitBash) {
    absolute = true;
    if (!layout.windows) return { error: `${shown} lies outside the packet (different path syntax)` };
    if (`${(drive ?? gitBash)[1].toUpperCase()}:` !== layout.root[0].toUpperCase()) return { error: `${shown} lies outside the packet (on another drive)` };
    rest = characters.slice(drive ? 3 : text[2] === "/" ? 3 : 2);
  } else if (!layout.windows && /^\/(?!\/)/.test(text)) {
    absolute = true;
    rest = characters.slice(1);
  } else if (/^[\\/]/.test(text)) return { error: `${shown} is not a path on a drive (a UNC or device path, a path from the root of the current drive, or a path of the shell's own file system such as /tmp or /dev)` };
  else if (/^[A-Za-z]:/.test(text)) return { error: `${shown} is relative to the current directory of its drive` };
  else if (cwd === OUTSIDE) return { error: `${shown} is a relative path, and the working directory is not known to be in the packet (it is the author's own until a cd into the packet that the command runs only after)` };
  else rest = characters;
  const components = [[]];
  for (const item of rest) { if (item.c === "/" || layout.windows && item.c === "\\") components.push([]); else components.at(-1).push(item); }
  let trailing = false;
  if (components.length > 1 && components.at(-1).length === 0) { components.pop(); trailing = true; }
  if (components.length === 1 && components[0].length === 0) components.pop();
  if (components.some(component => component.length === 0)) return { error: `${shown} has an empty component (a doubled separator)` };
  const plain = component => component.map(item => item.c).join("");
  const literal = component => !component.some(isGlobCharacter);
  const kept = [];
  for (const component of components) {
    if (plain(component) === "..") return { error: `${shown} has .. (refused in the compound form wherever it leads)` };
    if (literal(component) && plain(component) === ".") continue;
    kept.push(component);
  }
  let relative;
  if (absolute) {
    const root = layout.root.slice(1);
    if (kept.length < root.length || root.some((name, index) => !literal(kept[index]) || plain(kept[index]) !== name))
      return { error: `${shown} lies outside the packet (its directory is ${JSON.stringify(layout.root.join("/"))}, compared exactly: a case variant, an 8.3 short name, a trailing dot or space or a stream name is not it)` };
    relative = kept.slice(root.length);
  } else relative = [...(cwd ? cwd.split("/").map(name => [...name].map(c => ({ c, special: false }))) : []), ...kept];
  let current = [""];
  for (const [index, component] of relative.entries()) {
    const last = index === relative.length - 1;
    const next = [];
    if (literal(component)) {
      const name = plain(component);
      for (const directory of current) {
        const entry = layout.children.get(directory)?.find(item => item.name === name);
        if (!entry) return { error: `${shown} names ${JSON.stringify(directory ? `${directory}/${name}` : name)}, which is not a registered file or directory of the packet (names are compared exactly: a case variant, an 8.3 short name, a trailing dot or space or a stream name is not a registered name)` };
        if (!last && !entry.directory) return { error: `${shown} goes below the file ${JSON.stringify(entry.path)}` };
        next.push(entry.path);
      }
    } else {
      if (component[0].c === "." || (isGlobCharacter(component[0]) && component[0].c === "[")) return { error: `${shown} has a pattern that can match a name beginning with a dot (. and .. among them)` };
      const pattern = componentPattern(component);
      if (!pattern) return { error: `${shown} has a pattern the audit does not read (only * ? and a bracket of letters, digits, . _ and -)` };
      for (const directory of current)
        for (const entry of layout.children.get(directory) ?? []) if (pattern.test(entry.name) && ((last && !trailing) || entry.directory)) next.push(entry.path);
      if (!next.length) return { error: `${shown} is a pattern that matches no registered file or directory (the shell would pass it on as it is, or match what the packet does not register)` };
    }
    current = [...new Set(next)];
  }
  if (trailing && current.some(name => !layout.directories.has(name))) return { error: `${shown} ends with a separator after a file` };
  return { names: current };
}

/** The file names a checksum list gives (sha256sum -c: "<hash>  <name>", "<hash> *<name>", "<ALGORITHM> (<name>) = <hash>"), or null for a line of another form. */
function checksumListNames(text) {
  const names = [];
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line.trim()) continue;
    const name = /^[0-9a-fA-F]+ [ *](.+)$/.exec(line)?.[1] ?? /^[A-Z][A-Z0-9-]* \((.+)\) = [0-9a-fA-F]+$/.exec(line)?.[1] ?? null;
    if (name === null || line.startsWith("\\")) return null;
    names.push(name);
  }
  return names;
}

/**
 * The options of a GNU program (getopt_long, as coreutils and grep read them), by spec: flags (short options without a value),
 * withValue (short options with a value, attached or the next word), optionalAttached (short options whose value is only
 * attached), numeric (-NUM, the obsolete count form), long, longValue (a value after = or the next word) and longOptional
 * (a value only after =), all exact: an abbreviation of a long option, which getopt_long accepts, is refused, so is every
 * option not listed (those that write, execute, follow links or read file names from a file are left out). - (standard
 * input) as an operand is refused; an option after an operand is refused (read as an operand where POSIXLY_CORRECT is set);
 * an option or its value with a glob character outside quotes is refused. Returns { options: [{ name, value }], operands } or { error }.
 */
function gnuOptions(args, spec, program) {
  const options = [], operands = [];
  let ended = false;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index], text = word.text;
    // A process substitution is an operand (Bash passes /dev/fd/N); the caller judges its command and where it may stand.
    if (word.procsub) { operands.push(word); continue; }
    if (text === "-") return { error: `${program} names - (standard input) as an operand` };
    if (ended || !text.startsWith("-")) { operands.push(word); continue; }
    if (operands.length) return { error: `${program} has the option ${JSON.stringify(text)} after an operand` };
    if (word.globbed) return { error: `${program} has an option with a glob character outside quotes` };
    const valueOf = () => {
      const next = args[index + 1];
      if (!next) return null;
      if (next.globbed || next.procsub || next.expanded) return undefined;
      index += 1;
      return next.text;
    };
    if (text === "--") { ended = true; continue; }
    if (text.startsWith("--")) {
      const equals = text.indexOf("="), name = equals < 0 ? text.slice(2) : text.slice(2, equals), attached = equals < 0 ? null : text.slice(equals + 1);
      if (spec.long?.includes(name) && attached === null) { options.push({ name }); continue; }
      if (spec.longOptional?.includes(name)) { options.push({ name, value: attached }); continue; }
      if (spec.longValue?.includes(name)) {
        const value = attached ?? valueOf();
        if (typeof value !== "string") return { error: `${program} has --${name} without a value, or with a glob character outside quotes, a variable or a process substitution` };
        options.push({ name, value });
        continue;
      }
      return { error: `the ${program} option --${name}${attached === null ? "" : "=…"} is not one of those allowed (written in full)` };
    }
    if (spec.numeric && /^-\d+$/.test(text)) { options.push({ name: "count", value: text.slice(1) }); continue; }
    for (let at = 1; at < text.length; at += 1) {
      const letter = text[at];
      if (spec.flags?.includes(letter)) { options.push({ name: letter }); continue; }
      if (spec.optionalAttached?.includes(letter)) { options.push({ name: letter, value: text.slice(at + 1) || null }); break; }
      if (spec.withValue?.includes(letter)) {
        const value = text.slice(at + 1) || valueOf();
        if (typeof value !== "string") return { error: `${program} has -${letter} without a value, or with a glob character outside quotes, a variable or a process substitution` };
        options.push({ name: letter, value });
        break;
      }
      return { error: `the ${program} option -${letter} is not one of those allowed` };
    }
  }
  return { options, operands };
}

const GREP = { flags: "EFGPiyvwxclLoqsbHhnTZzaIrU", withValue: "emABCdD", numeric: true, pattern: true, none: "stdin",
  long: ["extended-regexp", "fixed-strings", "basic-regexp", "perl-regexp", "ignore-case", "no-ignore-case", "invert-match", "word-regexp", "line-regexp", "count",
    "files-with-matches", "files-without-match", "only-matching", "quiet", "silent", "no-messages", "byte-offset", "with-filename", "no-filename", "line-number",
    "initial-tab", "null", "null-data", "text", "recursive", "binary", "line-buffered"],
  longValue: ["regexp", "max-count", "after-context", "before-context", "context", "label", "include", "exclude", "exclude-dir", "directories", "devices", "binary-files"],
  longOptional: ["color", "colour"] };
const CHECKSUM = { flags: "bctwz", long: ["binary", "check", "tag", "text", "zero", "ignore-missing", "quiet", "status", "strict", "warn"], none: "stdin", checksums: true };
const HEAD_TAIL = { flags: "qvz", withValue: "cn", numeric: true, long: ["quiet", "silent", "verbose", "zero-terminated"], longValue: ["bytes", "lines"], none: "stdin" };
/**
 * The read-only programs of the compound form in Bash (GNU coreutils, grep, util-linux hexdump, file) and the options each may
 * have (gnuOptions). Left out on purpose: options that write (sort -o, uniq's second operand, file -C, file -p; sort -S and
 * --buffer-size, which make sort spill its input to temporary files, and --parallel with them; sort -m and --merge, which merge
 * at most 16 inputs at a time (GNU sort's NMERGE) and write the merge of more to temporary files, whatever their size: in Git
 * Bash TMPDIR=/nonexistent-tmp sort -m with 17 operands failed to create one, with 16 it did not; without -m, sort writes them
 * only for an input larger than its buffer), execute
 * (sort --compress-program), read file names or patterns from a file (--files0-from, grep -f, --exclude-from, file -f -m,
 * hexdump -f), follow links (-L -H -R --dereference), wait (tail -f), or change how operands are read (od --traditional).
 * outputOperand: the program writes to its second operand (uniq; xxd, read separately), so its operand must not have a glob
 * character outside quotes: one pattern word that matches two names is two operands to the shell (uniq I* is uniq INDEX.txt
 * INSTRUCTION.txt, which overwrites INSTRUCTION.txt), and the operand count is checked again after expansion (judgePipeline).
 * none: what a program reads without a path operand (stdin: standard input, which must be the output of a command before it in
 * a pipeline; cwd: the working directory, which must be known to be in the packet; error: nothing, refused). operands
 * "strings": not paths (tr's sets, basename's and dirname's names). sed, xxd, cd, echo, printf and true are read separately.
 */
const BASH_READERS = {
  ls: { flags: "aAbBcCdfFgGhiklmnNopqQrRsStuUvxXZ1", withValue: "ITw", none: "cwd",
    long: ["all", "almost-all", "author", "escape", "ignore-backups", "directory", "classify", "file-type", "full-time", "group-directories-first", "no-group",
      "human-readable", "si", "inode", "kibibytes", "numeric-uid-gid", "literal", "hide-control-chars", "show-control-chars", "quote-name", "recursive", "reverse", "size", "context"],
    longValue: ["block-size", "format", "hide", "ignore", "indicator-style", "quoting-style", "sort", "time", "time-style", "tabsize", "width"], longOptional: ["color", "colour"] },
  cat: { flags: "AbeEnstTuv", long: ["show-all", "number-nonblank", "show-ends", "number", "squeeze-blank", "show-tabs", "show-nonprinting"], none: "stdin" },
  head: HEAD_TAIL,
  tail: HEAD_TAIL,
  wc: { flags: "clmwL", long: ["bytes", "chars", "lines", "words", "max-line-length"], none: "stdin" },
  grep: GREP, egrep: GREP, fgrep: GREP,
  sha256sum: CHECKSUM, sha1sum: CHECKSUM, md5sum: CHECKSUM,
  od: { flags: "abcdfilosxv", withValue: "AjNt", optionalAttached: "wS", long: ["output-duplicates"], longValue: ["address-radix", "skip-bytes", "read-bytes", "format", "endian"],
    longOptional: ["width", "strings"], none: "stdin" },
  hexdump: { flags: "bcCdovx", withValue: "ens", none: "stdin" },
  file: { flags: "bhikN", long: ["brief", "mime", "mime-type", "mime-encoding", "no-dereference", "keep-going", "no-pad", "raw"], none: "error" },
  stat: { flags: "t", withValue: "c", long: ["terse"], longValue: ["format", "printf"], none: "error" },
  du: { flags: "abchkmsSx0lP", withValue: "dBt", long: ["all", "apparent-size", "bytes", "total", "human-readable", "si", "summarize", "separate-dirs", "one-file-system", "null",
    "count-links", "no-dereference"], longValue: ["max-depth", "block-size", "threshold"], none: "cwd" },
  sort: { flags: "bcCdfghiMnrRsuVz", withValue: "kt", long: ["ignore-leading-blanks", "dictionary-order", "ignore-case", "general-numeric-sort", "human-numeric-sort",
    "ignore-nonprinting", "month-sort", "numeric-sort", "reverse", "random-sort", "stable", "unique", "version-sort", "zero-terminated"],
    longValue: ["key", "field-separator", "sort"], longOptional: ["check"], none: "stdin" },
  uniq: { flags: "cdDiuz", withValue: "fsw", long: ["count", "repeated", "ignore-case", "unique", "zero-terminated"], longValue: ["skip-fields", "skip-chars", "check-chars"],
    longOptional: ["all-repeated", "group"], maxOperands: 1, outputOperand: true, none: "stdin" },
  cut: { flags: "nsz", withValue: "bcdf", long: ["only-delimited", "zero-terminated", "complement"], longValue: ["bytes", "characters", "fields", "delimiter", "output-delimiter"], none: "stdin" },
  tr: { flags: "cCdst", long: ["complement", "delete", "squeeze-repeats", "truncate-set1"], operands: "strings", minOperands: 1, maxOperands: 2, none: "stdin" },
  nl: { flags: "p", withValue: "bdfhilnsvw", long: ["no-renumber"], longValue: ["body-numbering", "section-delimiter", "footer-numbering", "header-numbering", "line-increment",
    "join-blank-lines", "number-format", "number-separator", "starting-line-number", "number-width"], none: "stdin" },
  basename: { flags: "az", withValue: "s", long: ["multiple", "zero"], longValue: ["suffix"], operands: "strings", minOperands: 1, none: "nothing" },
  dirname: { flags: "z", long: ["zero"], operands: "strings", minOperands: 1, none: "nothing" },
  // v8 (M9): programs that compare or join files. filesOnly: every operand a registered file (given a directory, diff, cmp and
  // comm open a file in it by name, or report it); operandCount: the operand words allowed. Left out on purpose: diff -r, -N,
  // --new-file, --unidirectional-new-file, -x, -X, --exclude(-from), -S, --from-file and --to-file (they read other files or
  // directories), -l and --paginate (diff runs pr), -D and the format options; cmp's SKIP operands; join -o (a -o form, though
  // join's names a format, not a file).
  comm: { flags: "123z", long: ["check-order", "nocheck-order", "total", "zero-terminated"], longValue: ["output-delimiter"], none: "error", filesOnly: true, operandCount: [2, 2] },
  cmp: { flags: "bls", withValue: "in", long: ["print-bytes", "verbose", "quiet", "silent"], longValue: ["ignore-initial", "bytes"], none: "error", filesOnly: true, operandCount: [2, 2] },
  diff: { flags: "abBcdEipqstTuwyZ", withValue: "CUWIF", long: ["text", "ignore-space-change", "ignore-blank-lines", "ignore-case", "ignore-all-space", "ignore-tab-expansion",
    "ignore-trailing-space", "strip-trailing-cr", "brief", "report-identical-files", "expand-tabs", "initial-tab", "minimal", "speed-large-files", "show-c-function", "side-by-side",
    "left-column", "suppress-common-lines", "normal", "suppress-blank-empty"], longValue: ["ignore-matching-lines", "show-function-line", "width", "label", "tabsize"],
  longOptional: ["unified", "context", "color"], none: "error", filesOnly: true, operandCount: [2, 2] },
  paste: { flags: "sz", withValue: "d", long: ["serial", "zero-terminated"], longValue: ["delimiters"], none: "stdin", filesOnly: true },
  join: { flags: "iz", withValue: "aejtv12", long: ["ignore-case", "check-order", "nocheck-order", "header", "zero-terminated"], none: "error", filesOnly: true, operandCount: [2, 2] },
};
const BASH_PROGRAM_NAMES = [...Object.keys(BASH_READERS), "sed", "xxd", "awk", "echo", "printf", "true", "cd"].sort();
/** The programs that may have a variable ("$name") in an argument: echo's and true's arguments, printf's after its format, and the value of awk -v (bashAwkCommand). */
const EXPANSION_PROGRAMS = new Set(["echo", "printf", "true", "awk"]);
/**
 * The programs that may have a process substitution <(…) as an operand: those that read their path operands as input (not cd,
 * echo, printf, true, tr, basename or dirname, and not uniq and xxd, which write to a second operand).
 */
const PROCSUB_PROGRAMS = new Set([...Object.entries(BASH_READERS).filter(([, spec]) => spec.operands !== "strings" && !spec.outputOperand).map(([name]) => name), "sed", "awk"]);
const SED_OPTIONS = { flags: "nErsuz", withValue: "e", long: ["quiet", "silent", "regexp-extended", "separate", "unbuffered", "null-data"], longValue: ["expression"] };
/** The refusal of a glob in the operand of a program that writes to its second operand (uniq, xxd). */
const OUTPUT_OPERAND_GLOB = program => `it has ${program} with a glob character outside quotes in its operand (a pattern that matches two names is two operands to the shell, and ${program}'s second operand is its output file)`;

/**
 * The length of a bracket expression of a sed or awk regular expression that every reading ends at the same place (null when it is
 * not one): [ and an optional ^, then at least one item, then ]. An item is a printable ASCII character other than \ [ ] and the
 * delimiter, or a class [:name:] of lower-case letters; the first item is not ^. So no ] first and no ^] (one reading takes that ]
 * for a character, another for the end), no \ (an escape to GNU awk, a character to POSIX), and no delimiter (GNU sed and GNU awk
 * read on past one inside brackets, other readings end there): between the ] of a class, where a reading that ignores classes ends
 * the expression, and the ] that ends it there is no delimiter, so every reading ends the regular expression at the same one.
 */
function simpleBracket(text, delimiter) {
  const match = /^\[\^?((?:\[:[a-z]+:\]|[\x20-\x5a\x5f-\x7e])(?:\[:[a-z]+:\]|[\x20-\x5a\x5e-\x7e])*)\]/.exec(text);
  return match && !match[1].includes(delimiter) ? match[0].length : null;
}
/** The refusal of a bracket expression that is not a simple one (simpleBracket). */
const BRACKET_REFUSED = "a bracket expression other than [ ] of printable ASCII characters (not \\ [ ] or the delimiter, not ^ first) and classes such as [:alpha:]";

/**
 * Where a sed s command ends (the index after its flags), or why it is refused: s, a delimiter (printable ASCII other than a space,
 * \ [ and ]), a regular expression and a replacement (a \ escapes the next character; no line break; in the regular expression
 * only simple bracket expressions, simpleBracket), and the flags g, p, a number, i, I, m and M. The flags w (it writes a file)
 * and e (it runs the pattern space as a command) are refused, and so is anything else after the flags (text after the command).
 */
function sedSubstitutionEnd(script, start) {
  const delimiter = script[start];
  if (delimiter === undefined || !/^[\x21-\x7e]$/.test(delimiter) || "\\[]".includes(delimiter)) return "an s command whose delimiter is not a printable ASCII character other than a space, \\, [ and ]";
  let at = start + 1;
  for (const part of ["regular expression", "replacement"]) {
    for (;;) {
      if (at >= script.length) return "an unterminated s command";
      const character = script[at];
      if (character === "\n") return `a line break in the ${part} of an s command`;
      if (character === "\\") {
        if (at + 1 >= script.length || script[at + 1] === "\n") return `a backslash before a line break in the ${part} of an s command`;
        at += 2;
        continue;
      }
      if (character === "[" && part === "regular expression") {
        const length = simpleBracket(script.slice(at), delimiter);
        if (length === null) return `${BRACKET_REFUSED} in an s command`;
        at += length;
        continue;
      }
      at += 1;
      if (character === delimiter) break;
    }
  }
  while (at < script.length && /[gpiImM0-9]/.test(script[at])) at += 1;
  if (script[at] === "w" || script[at] === "W") return "the flag \"w\" of the sed command \"s\" (it writes to a file)";
  if (script[at] === "e") return "the flag \"e\" of the sed command \"s\" (it runs the pattern space as a command)";
  return at;
}

/**
 * Why a sed script is not read-only (null when it is): each command, separated by ; or a line break, is an optional address or
 * address range (a line number, first~step, $, /regex/ with I or M, and for the second address also +N and ~N; only simple
 * bracket expressions in a regex, simpleBracket), an optional !, and one of p, =, l, q and Q (l, q and Q with an optional number),
 * or s (v8, M9; sedSubstitutionEnd: without the flags w and e). w, W, e, r, R, y, a, i, c, braces, labels, comments and every other
 * command are refused.
 */
function sedScriptProblem(script) {
  let at = 0;
  const blank = () => { while (at < script.length && (script[at] === " " || script[at] === "\t")) at += 1; };
  const digits = () => { const match = /^\d+/.exec(script.slice(at)); if (!match) return false; at += match[0].length; return true; };
  const regex = () => {
    if (script[at] !== "/") return false;
    for (at += 1; at < script.length && script[at] !== "/"; at += 1) {
      if (script[at] === "\n") return null;
      if (script[at] === "\\") { at += 1; if (at >= script.length || script[at] === "\n") return null; continue; }
      if (script[at] === "[") {
        const length = simpleBracket(script.slice(at), "/");
        if (length === null) return null;
        at += length - 1;
      }
    }
    if (at >= script.length) return null;
    at += 1;
    while (script[at] === "I" || script[at] === "M") at += 1;
    return true;
  };
  const address = second => {
    if (second && (script[at] === "+" || script[at] === "~")) { at += 1; return digits() ? true : null; }
    if (digits()) { if (!second && script[at] === "~") { at += 1; return digits() ? true : null; } return true; }
    if (script[at] === "$") { at += 1; return true; }
    return regex();
  };
  const malformed = `(a regular expression with a line break or without its end, or with ${BRACKET_REFUSED})`;
  for (;;) {
    while (at < script.length && /[ \t\n;]/.test(script[at])) at += 1;
    if (at >= script.length) return null;
    const first = address(false);
    if (first === null) return `a malformed address ${malformed}`;
    if (first) {
      blank();
      if (script[at] === ",") { at += 1; blank(); if (!address(true)) return `a malformed address range ${malformed}`; }
    }
    blank();
    if (script[at] === "!") { at += 1; blank(); }
    const command = script[at];
    if (command === undefined) return "an address without a command";
    at += 1;
    if (command === "s") {
      const end = sedSubstitutionEnd(script, at);
      if (typeof end === "string") return end;
      at = end;
    } else {
      if (!"p=lqQ".includes(command)) return `the sed command ${JSON.stringify(command)} (only p, =, l, q, Q and s without the flags w and e are allowed: w, W, e, r, R, y, a, i, c, braces and the others are not)`;
      if ("lqQ".includes(command)) { blank(); digits(); }
    }
    blank();
    if (at < script.length && !/[;\n]/.test(script[at])) return `text after the sed command ${JSON.stringify(command)}`;
  }
}

/**
 * sed: scripts of the commands sedScriptProblem allows (-n no longer required in v8: without it sed prints every line as well,
 * which reads nothing more); -i, -f and the others are refused. The script is not a process substitution; an operand may be one.
 */
function sedCommand(args) {
  const parsed = gnuOptions(args, SED_OPTIONS, "sed");
  if (parsed.error) return parsed;
  const scripts = parsed.options.filter(option => option.name === "e" || option.name === "expression").map(option => option.value);
  let operands = parsed.operands;
  if (!scripts.length) {
    if (!operands.length) return { error: "it has sed without a script" };
    if (operands[0].procsub) return { error: "it has a sed script from a process substitution" };
    if (operands[0].globbed) return { error: "it has a sed script with a glob character outside quotes" };
    scripts.push(operands[0].text);
    operands = operands.slice(1);
  }
  for (const script of scripts) {
    const problem = sedScriptProblem(script);
    if (problem) return { error: `it has sed with ${problem}` };
  }
  return { program: "sed", paths: operands.map(word => ({ word })), input: operands.length ? "files" : "stdin" };
}

/**
 * xxd (vim's), which reads each option by its first letters (-cols is -c, -ps is -p) and writes to a second operand: only the
 * whole words -a -b -C -d -e -E -i -p -u, and -c -g -l -o -s with a number (attached or the next word); at most one operand,
 * without a glob character outside quotes (a pattern that matches two names is two operands to the shell).
 */
function xxdCommand(args) {
  const operands = [];
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index], text = word.text;
    if (word.globbed && text.startsWith("-")) return { error: "it has an xxd option with a glob character outside quotes" };
    if (text === "-") return { error: "xxd names - (standard input) as an operand" };
    if (!text.startsWith("-")) { operands.push(word); continue; }
    if (operands.length) return { error: `xxd has the option ${JSON.stringify(text)} after an operand` };
    if (/^-[abCdeEipu]$/.test(text)) continue;
    const valued = /^-([cglos])(.*)$/.exec(text);
    if (!valued) return { error: `the xxd option ${JSON.stringify(text)} is not one of -a -b -C -d -e -E -i -p -u, or -c -g -l -o -s with a number (xxd reads options by their first letters; -r writes)` };
    let value = valued[2];
    if (!value) { value = args[index + 1]?.text; index += 1; }
    if (typeof value !== "string" || !/^[+-]?(?:0[xX][0-9a-fA-F]+|\d+)$/.test(value)) return { error: `xxd has -${valued[1]} without a number` };
  }
  if (operands.length > 1) return { error: "it has xxd with a second operand (its output file)" };
  if (operands.some(word => word.globbed)) return { error: OUTPUT_OPERAND_GLOB("xxd") };
  return { program: "xxd", paths: operands.map(word => ({ word })), input: operands.length ? "files" : "stdin", maxNames: 1 };
}

/**
 * Whether a printf format has a %n directive: a % that is not half of %%, then any run of Bash's flags (- + space # 0 '),
 * width and precision (digits, *, .), length modifiers (h j l L q t z, repeated) and $, then n. Bash's printf assigns the
 * number of characters printed so far to the variable the next argument names (Git Bash 5.3.9: printf 'ab%n' PATH set PATH to
 * 2, and so did %5n, %-n, %.3n, %*n, %ln, %hhn, %lln, %s%n and \%n; %%n, %qn and %1$n did not), and a PATH so set changes the
 * program every later allowed name runs. Every % of the format is looked at, also one inside a %(…)T time format, where %n is
 * strftime's line break and assigns nothing: refused all the same (stricter). A % written as an escape (\045n, \x25n) is
 * printed, not read as a directive (Git Bash 5.3.9), so the format's own text is enough.
 */
function printfAssigns(format) {
  for (let at = 0; at < format.length; at += 1) {
    if (format[at] !== "%") continue;
    if (format[at + 1] === "%") { at += 1; continue; }
    let next = at + 1;
    while (next < format.length && /[-+ #0'*.$\dhjlLqtz]/.test(format[next])) next += 1;
    if (format[next] === "n") return true;
  }
  return false;
}

/** A cd target: absolute, or relative beginning with ./ (bash looks any other relative name up in CDPATH first). */
const CD_TARGET = /^(?:[A-Za-z]:[\\/]|\/(?!\/)|\.(?:[\\/]|$))/;

/** The awk built-in functions a compound read may call (string and arithmetic ones); every other call is refused (bashAwkProgramProblem). */
const AWK_FUNCTIONS = new Set(["length", "substr", "index", "split", "sub", "gsub", "gensub", "match", "sprintf", "tolower", "toupper", "strtonum", "int", "sqrt", "exp",
  "log", "sin", "cos", "atan2", "rand", "srand"]);
/**
 * The awk keywords, by what may follow them: header (if, while, for: a ( whose ) is followed by a statement, where / begins a
 * regular expression), print (print, printf: a statement whose > outside parentheses is a redirection), expect (an operand may
 * follow: / begins a regular expression) and operand (an operand has ended: / is a division).
 */
const AWK_KEYWORDS = new Map([["if", "header"], ["while", "header"], ["for", "header"], ["print", "print"], ["printf", "print"], ["else", "expect"], ["do", "expect"],
  ["return", "expect"], ["exit", "expect"], ["delete", "expect"], ["in", "expect"], ["BEGIN", "operand"], ["END", "operand"], ["next", "operand"], ["nextfile", "operand"],
  ["break", "operand"], ["continue", "operand"]]);
/** The awk names a compound read may not use anywhere in its program (and may not assign with -v), with why. */
const AWK_REFUSED = new Map([
  ["getline", "it reads a file, a command's output or the next input"], ["system", "it runs a command"], ["close", "it closes a file or a command"],
  ["ENVIRON", "the environment"], ["PROCINFO", "gawk's process information and settings"], ["SYMTAB", "gawk's access to every variable by name"],
  ["FUNCTAB", "gawk's access to every function by name"], ["ARGV", "awk reads the files ARGV names"], ["ARGC", "awk reads the files ARGV names up to ARGC"],
  ["ARGIND", "gawk's index into ARGV"], ["function", "a user function"], ["func", "a user function"], ["BEGINFILE", "gawk's per-file patterns"],
  ["ENDFILE", "gawk's per-file patterns"], ["switch", "gawk's switch statement"], ["case", "gawk's switch statement"], ["default", "gawk's switch statement"],
  ["TEXTDOMAIN", "gawk's text domain: the message catalogs it reads"],
  // The built-in functions of gawk 5.4 (FUNCTAB in Git Bash, 2026-09-27) that AWK_FUNCTIONS leaves out, and intdiv (gawk -M).
  ...["and", "or", "xor", "compl", "lshift", "rshift", "asort", "asorti", "patsplit", "isarray", "typeof", "mkbool", "strftime", "systime", "mktime", "bindtextdomain",
    "dcgettext", "dcngettext", "intdiv"].map(name => [name, "a built-in function that is not one of those allowed"]),
]);

/** The index after an awk string literal that begins at start (a \ escapes the next character), or -1 for one with a line break or without its end. */
function awkStringEnd(program, start) {
  for (let at = start + 1; at < program.length; at += 1) {
    const character = program[at];
    if (character === "\n") return -1;
    if (character === "\\") {
      if (at + 1 >= program.length || program[at + 1] === "\n") return -1;
      at += 1;
      continue;
    }
    if (character === "\"") return at + 1;
  }
  return -1;
}

/** The index after an awk regular expression literal that begins at start, or why it is refused (a line break, no end, a bracket expression other than a simple one). */
function awkRegexEnd(program, start) {
  for (let at = start + 1; at < program.length; at += 1) {
    const character = program[at];
    if (character === "\n") return "a line break in a regular expression";
    if (character === "\\") {
      if (at + 1 >= program.length || program[at + 1] === "\n") return "a backslash before a line break in a regular expression";
      at += 1;
      continue;
    }
    if (character === "[") {
      const length = simpleBracket(program.slice(at), "/");
      if (length === null) return `${BRACKET_REFUSED} in a regular expression`;
      at += length - 1;
      continue;
    }
    if (character === "/") return at + 1;
  }
  return "a regular expression without its end";
}

/**
 * Why an awk program is not read-only (null when it is), read as GNU awk reads it (Git Bash's awk is gawk 5.4): patterns and
 * actions whose statements print to standard output (print, printf), assign, compute, test and loop (if, else, while, do, for,
 * break, continue, next, nextfile, exit, delete), with the string and arithmetic built-ins of AWK_FUNCTIONS (length also bare,
 * fflush only as fflush()); comments; strings and regular expressions of any characters but a line break. A / begins a regular
 * expression where an operand may begin (at the start, after an operator, (, [, a comma, ; a line break, { or }, after print,
 * printf, return, exit, delete, in, else and do, and after the ) of an if, while or for), and is a division after an operand (a
 * name, a number, a string, a regular expression, ) or ]); ++ and -- change neither. Refused: | (a pipe to or from a command,
 * also |&), >> anywhere and > after print or printf outside parentheses (a redirection), every name of AWK_REFUSED (getline in any
 * form, system, close, ENVIRON, PROCINFO, SYMTAB, FUNCTAB, ARGV, ARGC, TEXTDOMAIN, user functions, gawk's switch and per-file
 * patterns and the other built-ins), gawk's translatable strings _"…" (looked up in message catalogs), a call of a name that is
 * not an allowed built-in (a user function), fflush with an argument, @ (@include, @load,
 * @namespace, indirect calls), ::, a backslash outside a string or regular expression (a line continuation), and any other
 * character there (a character other than ASCII among them). gawk parses the whole program before it runs any of it, so a
 * program it cannot parse runs nothing.
 */
function bashAwkProgramProblem(program) {
  let at = 0, expect = true, headerNext = false, print = null;
  const parens = [];
  const endPrint = () => { if (print !== null && parens.length <= print) print = null; };
  while (at < program.length) {
    const character = program[at];
    if (headerNext && character !== "(" && character !== " " && character !== "\t") return "if, while or for without ( after it";
    if (character === " " || character === "\t") { at += 1; continue; }
    if (character === "\n" || character === ";") { endPrint(); expect = true; at += 1; continue; }
    if (character === "#") { while (at < program.length && program[at] !== "\n") at += 1; continue; }
    if (character === "\"") {
      const end = awkStringEnd(program, at);
      if (end < 0) return "a string with a line break or without its end";
      at = end;
      expect = false;
      continue;
    }
    if (character === "/" && expect) {
      const end = awkRegexEnd(program, at);
      if (typeof end === "string") return end;
      at = end;
      expect = false;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(program.slice(at))?.[0];
    if (name) {
      at += name.length;
      if (AWK_REFUSED.has(name)) return `${name} (${AWK_REFUSED.get(name)})`;
      if (name === "_" && program[at] === "\"") return "_\"…\" (a gawk translatable string: gawk looks it up in the message catalogs it reads)";
      if (name === "fflush") {
        const call = /^[ \t]*\([ \t]*\)/.exec(program.slice(at));
        if (!call) return "fflush with an argument (it names a file or a command)";
        at += call[0].length;
        expect = false;
        continue;
      }
      const keyword = AWK_KEYWORDS.get(name);
      if (keyword === "header") { headerNext = true; expect = true; continue; }
      if (keyword === "print") { print = parens.length; expect = true; continue; }
      if (keyword) { expect = keyword === "expect"; continue; }
      if (!AWK_FUNCTIONS.has(name) && program[at] === "(") return `a call of ${name}, which is not one of the built-in functions allowed (${[...AWK_FUNCTIONS].join(", ")})`;
      expect = false;
      continue;
    }
    const number = /^(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(program.slice(at))?.[0];
    if (number) { at += number.length; expect = false; continue; }
    if (character === "(") { parens.push(headerNext); headerNext = false; expect = true; at += 1; continue; }
    if (character === ")") {
      if (!parens.length) return "a ) without its (";
      expect = parens.pop();
      at += 1;
      continue;
    }
    if (character === "{" || character === "}") { endPrint(); expect = true; at += 1; continue; }
    if (character === "[") { expect = true; at += 1; continue; }
    if (character === "]") { expect = false; at += 1; continue; }
    if (character === "|") {
      if (program[at + 1] !== "|") return "| (a pipe to or from a command)";
      at += 2;
      expect = true;
      continue;
    }
    if (character === ">") {
      if (program[at + 1] === ">") return ">> (an output redirection)";
      if (print !== null && parens.length <= print) return "> after print or printf outside parentheses (an output redirection)";
      at += program[at + 1] === "=" ? 2 : 1;
      expect = true;
      continue;
    }
    if (character === ":" && program[at + 1] === ":") return ":: (a gawk namespace)";
    const operator = ["**=", "&&", "==", "!=", "<=", "!~", "++", "--", "+=", "-=", "*=", "/=", "%=", "^=", "**"].find(item => program.startsWith(item, at));
    if (operator) {
      at += operator.length;
      if (operator !== "++" && operator !== "--") expect = true;
      continue;
    }
    if ("+-*/%^!<~?:,=$".includes(character)) { at += 1; expect = true; continue; }
    return `the character ${JSON.stringify(character)} outside a string or regular expression (\\ @ \` & ' and characters other than ASCII are not read there)`;
  }
  if (parens.length) return "a ( without its )";
  if (headerNext) return "if, while or for without ( after it";
  return null;
}

/**
 * awk -v name=value: the name (in the literal text before any variable of the word, after skip characters), not one of
 * AWK_REFUSED, and the variables its value expands. { name, uses } or { error }.
 */
function awkAssignment(word, skip) {
  if (!word || word.procsub || word.globbed) return { error: "it has awk -v without name=value (or with a glob character outside quotes or a process substitution)" };
  const head = word.literalHead.slice(skip), equals = head.indexOf("=");
  const name = equals > 0 ? head.slice(0, equals) : null;
  if (name === null || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { error: "it has awk -v without name=value (the name and = before any variable)" };
  if (AWK_REFUSED.has(name) || AWK_KEYWORDS.has(name) || AWK_FUNCTIONS.has(name)) return { error: `it has awk -v ${name}=… (${AWK_REFUSED.get(name) ?? "a keyword or built-in function"})` };
  return { name, uses: word.expansions };
}

/**
 * awk (v8, M9): the options -F (a field separator: a literal value) and -v name=value (awkAssignment; the value may expand a
 * variable) only, before the program: -f, -i, --include, -E, -e, -l, --load, -o, -p, -d, -D, -W, -M and the others read a program
 * or a library from a file, load an extension, write a file or run a debugger. The program is a literal word without a glob
 * character outside quotes (bashAwkProgramProblem). Its operands are files (a process substitution among them), none beginning
 * with - and none of the form name=value (awk reads that as an assignment); without operands awk reads standard input.
 */
function bashAwkCommand(args) {
  const uses = new Set();
  let index = 0;
  for (; index < args.length; index += 1) {
    const word = args[index];
    if (word.procsub) return { error: "it has a process substitution where awk reads an option or its program" };
    if (!word.expanded && word.text === "--") { index += 1; break; }
    if (!word.literalHead.startsWith("-") || (!word.expanded && word.text === "-")) break;
    if (word.globbed) return { error: "it has an awk option with a glob character outside quotes" };
    const letter = word.literalHead[1];
    if (letter === "v") {
      const apart = !word.expanded && word.text === "-v";
      const assignment = apart ? awkAssignment(args[index + 1], 0) : awkAssignment(word, 2);
      if (assignment.error) return assignment;
      for (const name of assignment.uses) uses.add(name);
      if (apart) index += 1;
      continue;
    }
    if (letter === "F" && !word.expanded) {
      if (word.text.length > 2) continue;
      const value = args[index + 1];
      if (!value || value.expanded || value.procsub || value.globbed) return { error: "it has awk -F without a literal value" };
      index += 1;
      continue;
    }
    return { error: `the awk option ${JSON.stringify(word.literalHead)} is not one of -F and -v (-f, -i, --include, -E, -e, -l, --load, -o, -p, -d, -D, -W and the others read a program or a library from a file, load an extension, write a file or run a debugger)` };
  }
  const program = args[index];
  if (!program) return { error: "it has awk without a program" };
  if (program.expanded || program.procsub) return { error: "it has an awk program with a variable or from a process substitution" };
  if (program.globbed) return { error: "it has an awk program with a glob character outside quotes" };
  const problem = bashAwkProgramProblem(program.text);
  if (problem) return { error: `it has awk with ${problem}` };
  const operands = args.slice(index + 1);
  for (const word of operands) {
    if (word.procsub) continue;
    if (word.expanded) return { error: "it has a variable in an awk operand (only the value of -v may have one)" };
    if (word.text.startsWith("-")) return { error: `it has awk with ${JSON.stringify(word.text)} after its program (an option there, or - for standard input)` };
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word.text)) return { error: `it has the awk operand ${JSON.stringify(word.text)} of the form name=value (awk reads it as an assignment)` };
  }
  return { program: "awk", paths: operands.map(word => ({ word })), input: operands.length ? "files" : "stdin", uses: [...uses] };
}

/**
 * One simple command of a Bash compound read: { program, paths: [{ word }], input: "files" | "stdin" | "cwd" | "nothing",
 * checksums, uses, filesOnly } or { program: "cd", cd: { word } }, or { error }. The command name is the plain name of an allowed
 * program (BASH_PROGRAM_NAMES; not quoted, no path, no assignment before it). v8: a variable ("$name", uses) only in echo's and
 * true's arguments, printf's after its format and awk's -v value (EXPANSION_PROGRAMS); a process substitution only as a path
 * operand of a program that reads it as input (PROCSUB_PROGRAMS: not a grep pattern, a sed script, an awk program, nor a checksum
 * list of --check); awk (bashAwkCommand); comm, cmp, diff, paste and join (filesOnly, operandCount).
 */
function bashCommand(words) {
  const [name, ...args] = words;
  // An assignment (NAME=value, NAME+=value; Bash reads a first word so whether its value is quoted or not): only name=$(…) of a compound read, judged before.
  if (!name.procsub && !name.parts[0]?.quoted && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(name.literalHead))
    return { error: `it has the assignment ${JSON.stringify(name.literalHead)}… (only name=$(…) of a compound read, standing alone, is allowed)` };
  if (name.quoted || name.globbed || name.procsub) return { error: `it has the command name ${JSON.stringify(name.text)} quoted, with a glob character or a process substitution` };
  const program = name.text;
  if (args.some(word => word.expanded) && !EXPANSION_PROGRAMS.has(program))
    return { error: `it has a variable in an argument of ${program} (only echo's and true's arguments, printf's after its format and the value of awk -v may have one: elsewhere it could name a path or an option)` };
  if (args.some(word => word.procsub) && !PROCSUB_PROGRAMS.has(program)) return { error: `it has a process substitution <(…) as an argument of ${program}, which does not read it as an input file` };
  const uses = [...new Set(args.flatMap(word => word.expansions ?? []))];
  if (program === "cd") {
    if (args.length !== 1) return { error: "it has cd with other than one target (cd alone goes to the home directory)" };
    const [target] = args;
    if (target.text.startsWith("-")) return { error: "it has cd with an option, or cd - (the previous directory)" };
    if (target.globbed) return { error: "it has cd to a pattern" };
    if (!CD_TARGET.test(target.text)) return { error: `it has cd to ${JSON.stringify(target.text)}, which is neither absolute nor begins with ./ (bash looks such a name up in CDPATH first)` };
    return { program, cd: { word: target } };
  }
  if (program === "echo" || program === "printf" || program === "true") {
    if (args.some(word => word.globbed)) return { error: `it has ${program} with a glob character outside quotes (it would list the working directory)` };
    // Bash's printf reads its one option, -v, by getopt: -v NAME, and -vNAME attached (also "-vNAME", -v'NAME'), assign NAME
    // (PATH among them, which changes the program every later allowed name runs). Every first word beginning with - but -- is refused.
    // Its %n directive assigns a variable as well, so a format with one is refused (printfAssigns).
    if (program === "printf" && /^-/.test(args[0]?.text ?? "") && args[0].text !== "--") return { error: `it has printf with an option (${JSON.stringify(args[0].text)}: -v, written apart or attached as -vNAME, assigns a variable)` };
    // Its format (the first word, or the word after --) must not have a %n directive, which assigns a variable too (printfAssigns).
    const format = program === "printf" ? (args[0]?.text === "--" && !args[0].expanded ? args[1] : args[0]) : null;
    if (format?.expanded) return { error: "it has printf with a variable in its format (it could hold %n, which assigns a variable)" };
    if (format && printfAssigns(format.text)) return { error: `it has printf with %n in its format (${JSON.stringify(format.text)}: %n assigns the number of characters printed so far to the variable its argument names, PATH among them)` };
    return { program, paths: [], input: "nothing", uses };
  }
  if (program === "sed") return sedCommand(args);
  if (program === "xxd") return xxdCommand(args);
  if (program === "awk") return bashAwkCommand(args);
  const spec = Object.hasOwn(BASH_READERS, program) ? BASH_READERS[program] : null;
  if (!spec) return { error: `it runs ${JSON.stringify(program)}, which is not one of the read-only programs of the compound form (${BASH_PROGRAM_NAMES.join(", ")})` };
  const parsed = gnuOptions(args, spec, program);
  if (parsed.error) return parsed;
  const has = (...names) => parsed.options.some(option => names.includes(option.name));
  let operands = parsed.operands;
  if (spec.pattern && !has("e", "regexp")) {
    if (!operands.length) return { error: `it has ${program} without a pattern` };
    if (operands[0].procsub) return { error: `it has a ${program} pattern from a process substitution` };
    if (operands[0].globbed) return { error: `it has a ${program} pattern with a glob character outside quotes` };
    operands = operands.slice(1);
  }
  if (spec.operandCount && (operands.length < spec.operandCount[0] || operands.length > spec.operandCount[1]))
    return { error: `it has ${program} with ${operands.length} operand(s) (${spec.operandCount[0] === spec.operandCount[1] ? `exactly ${spec.operandCount[0]}` : `${spec.operandCount[0]} to ${spec.operandCount[1]}`} allowed)` };
  if (spec.filesOnly && operands.length) return { program, paths: operands.map(word => ({ word })), input: "files", filesOnly: true };
  if (spec.operands === "strings") {
    if (operands.some(word => word.globbed)) return { error: `it has ${program} with a glob character outside quotes` };
    if (operands.length < (spec.minOperands ?? 0) || operands.length > (spec.maxOperands ?? Infinity)) return { error: `it has ${program} with ${operands.length} operand(s)` };
    return { program, paths: [], input: spec.none };
  }
  if (spec.maxOperands !== undefined && operands.length > spec.maxOperands) return { error: `it has ${program} with a second operand (its output file)` };
  if (spec.outputOperand && operands.some(word => word.globbed)) return { error: OUTPUT_OPERAND_GLOB(program) };
  const checksums = Boolean(spec.checksums) && has("c", "check");
  if (checksums && operands.some(word => word.procsub)) return { error: `it has ${program} --check of a process substitution (the files its list names are not known)` };
  if (operands.length) return { program, paths: operands.map(word => ({ word })), input: "files", checksums, ...(spec.outputOperand ? { maxNames: spec.maxOperands } : {}) };
  if (checksums) return { error: `it has ${program} --check reading its checksum list from standard input` };
  const recursive = spec.pattern && (has("r", "recursive") || parsed.options.some(option => ["d", "directories"].includes(option.name) && option.value === "recurse"));
  const none = recursive ? "cwd" : spec.none;
  if (none === "error") return { error: `it has ${program} without a path` };
  return { program, paths: [], input: none };
}

const PS_SWITCH = "switch", PS_VALUE = "value", PS_NUMBER = "number", PS_PATH = "path", PS_LITERAL = "literal", PS_ACTION = "action", PS_NAME = "name", PS_PROPERTY = "property";
const PS_PATHS = { path: PS_PATH, literalpath: PS_LITERAL };
/**
 * The property names Select-Object, Sort-Object and Measure-Object may name (PS_PROPERTY; exact, any case, no wildcard): on the
 * objects the allowed cmdlets emit (files and directories of the packet, the strings of Get-Content, hashes, matches, measures)
 * each is a string, a number, a date or an enumeration. Left out on purpose: Parent, Directory and Root (directories outside the
 * packet, which Format-Hex would open), PSDrive and PSProvider (their Root, Home and Drives: the drive and the home directory),
 * PSPath and PSParentPath, VersionInfo, and a wildcard (* selects all of them).
 */
const PS_SCALAR_PROPERTIES = ["Algorithm", "Average", "BaseName", "Characters", "Count", "Extension", "Filename", "FullName", "Hash", "LastWriteTime", "Length", "Line",
  "LineNumber", "Lines", "Maximum", "Minimum", "Mode", "Name", "Path", "Sum", "Words"];
const PS_SCALAR_PROPERTY_NAMES = new Set(PS_SCALAR_PROPERTIES.map(name => name.toLowerCase()));
/** Name filters (a name, or a name pattern, below the path; no separator, colon or ..: .NET would take those as a path). */
const PS_FILTERS = { filter: PS_NAME, include: PS_NAME, exclude: PS_NAME };
const PS_PATH_ALIASES = { pspath: "literalpath", lp: "literalpath", ea: "erroraction" };
/**
 * The read-only cmdlets of the compound form in PowerShell, with the names that call them (aliases included), their parameters
 * (full names, and the aliases listed; an abbreviation is refused), positional parameters, and what each reads without a path
 * (none: cwd, the working directory, only at the start of a pipeline; stdin, the objects piped into it, only after a |; error,
 * refused). A cmdlet with a path begins its pipeline (a path can also bind from the objects piped into it). Left out: -Stream
 * (alternate data streams), -Wait, -Credential, -FollowSymlink, the common parameters (-OutVariable, -PipelineVariable and the
 * others assign variables), and every cmdlet that writes or runs something (Out-File, Set-Content, Add-Content, Tee-Object,
 * Invoke-*, Start-Process, Export-*, New-Item, Remove-Item, Copy-Item, Set-Alias ...). Set-Location (cd) stands alone in its
 * pipeline. items: the cmdlet emits file and directory objects (Get-Item, Get-ChildItem); opensItems: without a path the cmdlet
 * opens the file and directory objects piped into it (Format-Hex opens a FileSystemInfo, Select-String a FileInfo), so it must
 * not follow a cmdlet that emits them anywhere earlier in its pipeline (judgePipeline): only its paths are checked, not theirs.
 */
const POWERSHELL_READERS = {
  "Get-Content": { names: ["get-content", "gc", "cat", "type"], positional: ["path"], none: "error", aliases: { ...PS_PATH_ALIASES, head: "totalcount", first: "totalcount", last: "tail" },
    parameters: { ...PS_PATHS, ...PS_FILTERS, raw: PS_SWITCH, totalcount: PS_NUMBER, tail: PS_NUMBER, readcount: PS_NUMBER, encoding: PS_VALUE, delimiter: PS_VALUE, erroraction: PS_ACTION } },
  "Get-ChildItem": { names: ["get-childitem", "gci", "ls", "dir"], positional: ["path", "filter"], none: "cwd", items: true, aliases: PS_PATH_ALIASES,
    parameters: { ...PS_PATHS, ...PS_FILTERS, recurse: PS_SWITCH, depth: PS_NUMBER, force: PS_SWITCH, name: PS_SWITCH, file: PS_SWITCH, directory: PS_SWITCH, hidden: PS_SWITCH,
      readonly: PS_SWITCH, system: PS_SWITCH, attributes: PS_VALUE, erroraction: PS_ACTION } },
  "Get-Item": { names: ["get-item", "gi"], positional: ["path"], none: "error", items: true, aliases: PS_PATH_ALIASES, parameters: { ...PS_PATHS, ...PS_FILTERS, force: PS_SWITCH, erroraction: PS_ACTION } },
  "Test-Path": { names: ["test-path"], positional: ["path"], none: "error", aliases: PS_PATH_ALIASES,
    parameters: { ...PS_PATHS, ...PS_FILTERS, pathtype: PS_VALUE, isvalid: PS_SWITCH, erroraction: PS_ACTION } },
  "Get-FileHash": { names: ["get-filehash"], positional: ["path"], none: "error", aliases: PS_PATH_ALIASES, parameters: { ...PS_PATHS, algorithm: PS_VALUE, erroraction: PS_ACTION } },
  "Format-Hex": { names: ["format-hex", "fhx"], positional: ["path"], none: "stdin", opensItems: true, aliases: PS_PATH_ALIASES,
    parameters: { ...PS_PATHS, encoding: PS_VALUE, raw: PS_SWITCH, count: PS_NUMBER, offset: PS_NUMBER, erroraction: PS_ACTION } },
  "Select-String": { names: ["select-string", "sls"], positional: ["pattern", "path"], none: "stdin", opensItems: true, requires: "pattern", aliases: PS_PATH_ALIASES,
    parameters: { ...PS_PATHS, pattern: PS_VALUE, simplematch: PS_SWITCH, casesensitive: PS_SWITCH, context: PS_NUMBER, allmatches: PS_SWITCH, notmatch: PS_SWITCH, list: PS_SWITCH,
      quiet: PS_SWITCH, encoding: PS_VALUE, include: PS_NAME, exclude: PS_NAME, raw: PS_SWITCH, noemphasis: PS_SWITCH, erroraction: PS_ACTION } },
  "Measure-Object": { names: ["measure-object", "measure"], positional: ["property"], none: "stdin",
    parameters: { line: PS_SWITCH, word: PS_SWITCH, character: PS_SWITCH, ignorewhitespace: PS_SWITCH, property: PS_PROPERTY, sum: PS_SWITCH, average: PS_SWITCH, maximum: PS_SWITCH, minimum: PS_SWITCH } },
  "Select-Object": { names: ["select-object", "select"], positional: ["property"], none: "stdin",
    parameters: { first: PS_NUMBER, last: PS_NUMBER, skip: PS_NUMBER, skiplast: PS_NUMBER, index: PS_NUMBER, property: PS_PROPERTY, expandproperty: PS_PROPERTY, excludeproperty: PS_PROPERTY, unique: PS_SWITCH } },
  "Sort-Object": { names: ["sort-object", "sort"], positional: ["property"], none: "stdin",
    parameters: { property: PS_PROPERTY, descending: PS_SWITCH, unique: PS_SWITCH, casesensitive: PS_SWITCH, stable: PS_SWITCH, top: PS_NUMBER, bottom: PS_NUMBER } },
  "Set-Location": { names: ["set-location", "cd", "sl", "chdir"], positional: ["path"], cd: true, aliases: PS_PATH_ALIASES, parameters: { ...PS_PATHS } },
};
const POWERSHELL_NAMES = new Map(Object.entries(POWERSHELL_READERS).flatMap(([cmdlet, spec]) => spec.names.map(name => [name, cmdlet])));

/**
 * One simple command of a PowerShell compound read, as bashCommand: the command name is an allowed cmdlet or alias (any case,
 * not quoted: a quoted first word is a string, not a command), each word is one quoted or one unquoted span, a parameter is
 * -Name written whole (-Name:value, -- and --% are refused), values of numbers are digits, -ErrorAction is SilentlyContinue,
 * Stop, Continue or Ignore, and every other word binds to a positional parameter. position: its place in the pipeline;
 * alone: the pipeline has no other command.
 */
function powerShellCommand(words, { position, alone }) {
  const [name, ...args] = words;
  if (name.quoted) return { error: `it has the quoted command name ${JSON.stringify(name.text)} (PowerShell reads it as a string, not a command)` };
  const cmdlet = POWERSHELL_NAMES.get(name.text.toLowerCase());
  if (!cmdlet) return { error: `it runs ${JSON.stringify(name.text)}, which is not one of the read-only cmdlets of the compound form (${[...POWERSHELL_NAMES.keys()].sort().join(", ")})` };
  const spec = POWERSHELL_READERS[cmdlet];
  const bound = new Map();
  let positional = 0;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (word.joined) return { error: `in PowerShell the word ${JSON.stringify(word.text)} joins quoted and unquoted spans` };
    if (!word.quoted && word.text.startsWith("-")) {
      const match = /^-([A-Za-z][A-Za-z0-9]*)$/.exec(word.text);
      if (!match) return { error: `it has ${JSON.stringify(word.text)} (a -Name:value parameter, -- or --%, or a word beginning with - that is not a parameter)` };
      // Own keys only: a name such as -constructor must not find Object.prototype's through a lookup on these plain objects.
      const lower = match[1].toLowerCase(), parameter = spec.aliases && Object.hasOwn(spec.aliases, lower) ? spec.aliases[lower] : lower;
      const kind = Object.hasOwn(spec.parameters, parameter) ? spec.parameters[parameter] : null;
      if (!kind) return { error: `the ${cmdlet} parameter ${word.text} is not one of those allowed (written in full)` };
      if (bound.has(parameter)) return { error: `${cmdlet} has ${parameter} twice` };
      if (kind === PS_SWITCH) { bound.set(parameter, true); continue; }
      const value = args[index + 1];
      if (!value || value.joined || (!value.quoted && value.text.startsWith("-"))) return { error: `the ${cmdlet} parameter ${word.text} has no value` };
      bound.set(parameter, value);
      index += 1;
      continue;
    }
    const parameter = spec.positional?.[positional];
    positional += 1;
    if (!parameter || bound.has(parameter)) return { error: `the argument ${JSON.stringify(word.text)} binds to no parameter of ${cmdlet}` };
    bound.set(parameter, word);
  }
  for (const [parameter, value] of bound) {
    const kind = spec.parameters[parameter];
    if (kind === PS_NUMBER && !/^\d+$/.test(value.text)) return { error: `the ${cmdlet} parameter -${parameter} has ${JSON.stringify(value.text)}, not a number` };
    if (kind === PS_ACTION && !/^(?:SilentlyContinue|Stop|Continue|Ignore)$/i.test(value.text)) return { error: `-ErrorAction ${JSON.stringify(value.text)} is not SilentlyContinue, Stop, Continue or Ignore` };
    if (kind === PS_NAME && (/[\\/:]/.test(value.text) || value.text.includes(".."))) return { error: `the ${cmdlet} parameter -${parameter} has ${JSON.stringify(value.text)}, which is not a name filter (a separator, a colon or ..)` };
    if (kind === PS_PROPERTY && !PS_SCALAR_PROPERTY_NAMES.has(value.text.toLowerCase()))
      return { error: `the ${cmdlet} parameter -${parameter} has ${JSON.stringify(value.text)}, which is not one of the scalar properties allowed (${PS_SCALAR_PROPERTIES.join(", ")}; `
        + "Parent, Directory, Root, PSDrive, PSProvider and a wildcard lead to objects outside the packet)" };
  }
  const paths = ["path", "literalpath"].filter(parameter => bound.has(parameter)).map(parameter => ({ word: bound.get(parameter), literal: parameter === "literalpath" }));
  if (spec.cd) {
    if (!alone) return { error: "it has Set-Location in a pipeline" };
    if (paths.length !== 1) return { error: "it has Set-Location with other than one target" };
    const [target] = paths;
    if (!target.literal && [...target.word.text].some(character => GLOB.has(character))) return { error: "it has Set-Location to a pattern" };
    if (!CD_TARGET.test(target.word.text)) return { error: `it has Set-Location to ${JSON.stringify(target.word.text)}, which is neither absolute nor begins with .\\ or ./` };
    return { program: cmdlet, cd: target };
  }
  if (spec.requires && !bound.has(spec.requires)) return { error: `it has ${cmdlet} without -${spec.requires}` };
  const marks = { ...(spec.items ? { items: true } : {}), ...(spec.opensItems ? { opensItems: true } : {}) };
  if (paths.length) {
    if (position > 0) return { error: `it has ${cmdlet} with a path after a | (a path can also bind from the objects piped into it)` };
    return { program: cmdlet, paths, input: "files", ...marks };
  }
  if (spec.none === "error") return { error: `it has ${cmdlet} without a path` };
  if (spec.none === "cwd" && position > 0) return { error: `it has ${cmdlet} without a path after a | (its path binds from the objects piped into it)` };
  return { program: cmdlet, paths: [], input: spec.none, ...marks };
}

/**
 * One pipeline of a compound read, judged in each state it can run in (states: { cwd, ok, vars }, the working directory and the
 * variables the command has assigned there): what it reads (found.reads: packet names, as written; "" is the packet itself), its
 * programs (found.programs), where its cd goes (found.directories; found.cdTargets the targets as written, when a cd is taken to
 * succeed: mode.cdMayFail false), and for a cd the directory it goes to from each working directory (cd: Map), for an assignment
 * name=$(…) the variable it assigns (assigns). A command that reads standard input must come after a |; cd and an assignment
 * stand alone. A variable it expands must have been assigned in every state it can run in (else it is the author's environment's).
 * The command of a process substitution and of an assignment's substitution is judged as a compound read of its own
 * (judgeCompound), in the working directories and with the variables of the command it belongs to (a subshell: its cd and its
 * assignments stay inside). { error } for the first thing that is not allowed.
 */
function judgePipeline(pipeline, states, layout, tool, mode, found) {
  const cwds = [...new Set(states.map(state => state.cwd))];
  const analyses = [];
  for (const [position, command] of pipeline.commands.entries()) {
    const assignment = command.words.find(word => word.assignment);
    if (assignment) {
      if (command.words.length > 1 || command.redirs.length || pipeline.commands.length > 1)
        return { error: "it has name=$(…) other than as an assignment standing alone as a command (no other word, no redirection, no pipe)" };
      analyses.push({ program: null, assigns: assignment.assignment.name, substitution: assignment.assignment.tokens });
      continue;
    }
    const analysis = tool === "PowerShell" ? powerShellCommand(command.words, { position, alone: pipeline.commands.length === 1 }) : bashCommand(command.words);
    if (analysis.error) return analysis;
    if (analysis.cd && pipeline.commands.length > 1) return { error: "it has cd in a pipeline" };
    // A cd taken to succeed (cdAssumed, v8) carries no redirection (M9 review): its error in the output is what shows that the
    // assumption failed (compoundShellReadConformity), and 2>/dev/null or >/dev/null 2>&1 on it would send that error away.
    if (analysis.cd && !mode.cdMayFail && command.redirs.length)
      return { error: `its cd to ${JSON.stringify(analysis.cd.word.text)} is taken to succeed (the command is a read only if its cds into the packet succeed), and that cd has a redirection: `
        + "its error, which would show that it failed, must be free to reach the output (a cd that the command does not need to succeed may carry one)" };
    if (analysis.input === "stdin" && position === 0) return { error: `it has ${analysis.program} reading standard input that is not the output of a command before it in a pipeline` };
    // Format-Hex and Select-String open the file and directory objects piped into them; only the paths of the cmdlet that emitted
    // those objects are checked, and nothing checks what the objects are by the time they arrive. They may follow only cmdlets that
    // emit none (Get-Content, Get-FileHash, Test-Path, Measure-Object, and Select-Object or Sort-Object over those).
    const emitter = analysis.opensItems ? analyses.find(earlier => earlier.items) : null;
    if (emitter) return { error: `it has ${analysis.program} without a path after ${emitter.program} (${analysis.program} opens the file and directory objects piped into it, whose paths are not checked)` };
    analyses.push(analysis);
  }
  for (const analysis of analyses) {
    const unassigned = (analysis.uses ?? []).find(name => states.some(state => !state.vars.has(name)));
    if (unassigned !== undefined)
      return { error: `it has "$${unassigned}", which the command has not assigned (name=$(…)) before it wherever it runs (unassigned, it is the author's environment's)` };
  }
  found.programs.push(...analyses.filter(analysis => analysis.program).map(analysis => analysis.program));
  // A substitution's command runs in a subshell, in the working directory and with the variables of the command it belongs to.
  const substituted = (tokens, what) => {
    const structure = compoundStructure(tokens);
    const judged = structure.error ? structure : judgeCompound(structure, states.map(state => ({ cwd: state.cwd, ok: true, vars: state.vars })), layout, tool, mode, found);
    return judged.error ? { error: `in ${what}, ${judged.error}` } : null;
  };
  let cd = null, assigns = null;
  for (const analysis of analyses) {
    if (analysis.substitution) {
      const failed = substituted(analysis.substitution, `the substitution of ${analysis.assigns}=$(…)`);
      if (failed) return failed;
      assigns = analysis.assigns;
      continue;
    }
    if (analysis.cd) {
      cd = new Map();
      for (const cwd of cwds) {
        const resolved = resolvePacketPath(pathCharacters(analysis.cd.word, { tool, literal: true }), cwd, layout, tool);
        if (resolved.error) return { error: `its ${analysis.program} target ${resolved.error}` };
        if (resolved.names.length !== 1 || !layout.directories.has(resolved.names[0])) return { error: `its ${analysis.program} target ${JSON.stringify(analysis.cd.word.text)} is not a registered directory of the packet` };
        cd.set(cwd, resolved.names[0]);
        found.directories.add(resolved.names[0]);
      }
      if (!mode.cdMayFail) found.cdTargets.add(analysis.cd.word.text);
      continue;
    }
    for (const item of analysis.paths) {
      if (!item.word.procsub) continue;
      const failed = substituted(item.word.procsub, `its ${analysis.program} process substitution <(…)`);
      if (failed) return failed;
    }
    for (const cwd of cwds) {
      if (analysis.input === "cwd") {
        if (cwd === OUTSIDE) return { error: `it has ${analysis.program} reading the working directory, which is not known to be in the packet` };
        found.reads.add(cwd);
      }
      for (const item of analysis.paths) {
        if (item.word.procsub) continue;
        const resolved = resolvePacketPath(pathCharacters(item.word, { tool, literal: item.literal === true }), cwd, layout, tool);
        if (resolved.error) return { error: `its ${analysis.program} path ${resolved.error}` };
        // After glob expansion: a program that writes to its second operand must still have one (bashCommand refuses the glob too).
        if (analysis.maxNames !== undefined && resolved.names.length > analysis.maxNames)
          return { error: `its ${analysis.program} operand names ${resolved.names.length} packet entries (the shell passes each as an operand, and ${analysis.program}'s second operand is its output file)` };
        // comm, cmp, diff, paste and join compare files: given a directory, they open a file in it by name, or report it.
        const directory = analysis.filesOnly ? resolved.names.find(name => !layout.files.has(name)) : undefined;
        if (directory !== undefined) return { error: `its ${analysis.program} operand ${JSON.stringify(item.word.text)} names the directory ${JSON.stringify(directory || ".")} (only registered files are allowed there)` };
        for (const name of resolved.names) found.reads.add(name);
        if (!analysis.checksums) continue;
        // sha256sum --check opens the files its lists name, relative to the working directory: they must be registered files too.
        for (const list of resolved.names) {
          const listed = layout.texts.has(list) && layout.texts.get(list) !== null ? checksumListNames(layout.texts.get(list)) : null;
          if (!listed) return { error: `it has ${analysis.program} --check of ${JSON.stringify(list)}, whose registered content is not known or not a checksum list the audit reads` };
          for (const named of listed) {
            const target = resolvePacketPath([...named].map(c => ({ c, special: false })), cwd, layout, tool);
            if (target.error) return { error: `its ${analysis.program} --check list ${JSON.stringify(list)} names a file to open, and ${target.error}` };
            if (target.names.some(name => !layout.files.has(name))) return { error: `its ${analysis.program} --check list ${JSON.stringify(list)} names a directory` };
            for (const name of target.names) found.reads.add(name);
          }
        }
      }
    }
  }
  return { cd, assigns };
}

/**
 * The states a list of commands can end in, judged from the states it can begin in (initial: { cwd, ok, vars }), or { error }.
 * The working directory and the assigned variables are followed through the command: before the first cd the directory is the
 * author's own (OUTSIDE); cd goes to a registered directory when it succeeds and, where it may fail (mode.cdMayFail), stays when
 * it fails; an assignment name=$(…) assigns name whether its command succeeds or fails; && runs what follows only after success,
 * || only after failure, ; and a line break always, and a | runs every command of a pipeline in the directory it began in. A
 * pipeline that cannot run is judged in the author's directory, without variables (stricter).
 */
function judgeCompound(structure, initial, layout, tool, mode, found) {
  const key = state => `${state.cwd === OUTSIDE ? "\u0000" : state.cwd}|${state.ok}|${[...state.vars].sort().join(",")}`;
  const unique = states => [...new Map(states.map(state => [key(state), state])).values()];
  let states = unique(initial);
  for (const list of structure.lists) {
    let current = states;
    for (const pipeline of list) {
      const runs = pipeline.connector === "&&" ? current.filter(state => state.ok) : pipeline.connector === "||" ? current.filter(state => !state.ok) : current;
      const skipped = current.filter(state => !runs.includes(state));
      const judged = judgePipeline(pipeline, runs.length ? runs : [{ cwd: OUTSIDE, ok: true, vars: new Set() }], layout, tool, mode, found);
      if (judged.error) return judged;
      // Every command may succeed or fail; a cd that succeeds is in its target, one that fails (where it may) where it was.
      const outcomes = runs.flatMap(state => {
        const vars = judged.assigns ? new Set([...state.vars, judged.assigns]) : state.vars;
        if (!judged.cd) return [{ cwd: state.cwd, ok: true, vars }, { cwd: state.cwd, ok: false, vars }];
        const arrived = { cwd: judged.cd.get(state.cwd), ok: true, vars };
        return mode.cdMayFail ? [arrived, { cwd: state.cwd, ok: false, vars }] : [arrived];
      });
      current = unique([...skipped, ...outcomes]);
    }
    states = current;
  }
  return { states };
}

/**
 * Whether a shell command is a compound read of the packet (owner decision D1 (b′), M9 step 0; widened in v8 after M9): it parses
 * whole (bashTokens or powerShellTokens, then compoundStructure) as simple commands joined only by ; && || | and line breaks; every
 * simple command is an allowed read-only program used read-only (bashCommand, powerShellCommand) or, in Bash, an assignment
 * name=$(…) standing alone; the command of every process substitution and assignment is such a read too; and every path it touches
 * is a registered file or directory of this request's packet (resolvePacketPath; globs expanded against the registered names),
 * given absolute or relative to a working directory that a cd into the packet has set (judgeCompound). So "cd <packet> && cat
 * request.txt" reads the packet. In PowerShell, and in Bash whenever the command is a compound read with it, a cd may fail and leave
 * what follows in the author's directory, so "cd <packet>; cat request.txt" is not a read there. In Bash (v8, M9), a command that
 * is a compound read only when its cds succeed is one, with cdAssumed (the targets as written): a cd into a registered directory
 * of the packet succeeds while the packet is in place, which it is for the whole request (written before the author starts,
 * checked at publication and at the audit, and no clean call can remove it); that invariant is the guarantee. As a second check,
 * compoundShellReadConformity refuses such a call whose output shows that cd's error, and such a cd may carry no redirection
 * (judgePipeline; M9 review), so that its error cannot be sent away from the output. registered: packet-relative name (lower case) -> registered text; files: the registered names as
 * written (the packet manifest's). background: the call ran in the background. Returns { eligible, reason, programs, reads (packet
 * names as written, "" the packet itself), directories (where cd went), cdAssumed? }. The output of such a call is not compared
 * with the registered packet: it is recorded as the channel difference packet_shell_read_unverified (compoundShellReadConformity).
 */
export function compoundPacketShellRead(command, packetDir, { tool = null, registered = null, files = null, background = false } = {}) {
  const no = reason => ({ eligible: false, reason });
  if (!packetDir) return no("there is no packet");
  if (!SHELL_TOOLS.has(tool)) return no(`${JSON.stringify(tool)} is not a shell tool`);
  if (!(registered instanceof Map) || registered.size === 0) return no("the registered packet is not known");
  if (typeof command !== "string" || !command.trim()) return no("it has no command text");
  if (background) return no("it runs in the background (its output reaches the author through another tool)");
  // In Bash the characters are read by bashTokens (other than ASCII only inside single quotes).
  if (tool === "PowerShell" && !COMPOUND_TEXT.test(command)) return no("it has a character other than printable ASCII, a tab or a line break (a carriage return, a non-breaking or other Unicode space, a typographic quote or any other character), which the shells do not read as this check does");
  const lexed = tool === "PowerShell" ? powerShellTokens(command) : bashTokens(command);
  if (lexed.error) return no(lexed.error);
  const structure = compoundStructure(lexed.tokens);
  if (structure.error) return no(structure.error);
  const layout = packetLayout(packetDir, registered, files);
  const attempt = cdMayFail => {
    const found = { reads: new Set(), programs: [], directories: new Set(), cdTargets: new Set() };
    const judged = judgeCompound(structure, [{ cwd: OUTSIDE, ok: true, vars: new Set() }], layout, tool, { cdMayFail }, found);
    return judged.error ? { error: judged.error } : { found };
  };
  // A cd may fail, first; in Bash, when that is not a compound read, with every cd into the packet succeeding (its error then says why not).
  let judged = attempt(true), assumed = false;
  if (judged.error && tool === "Bash") {
    judged = attempt(false);
    assumed = !judged.error;
  }
  if (judged.error) return no(judged.error);
  const { found } = judged;
  const names = [...found.reads].sort();
  const cdAssumed = assumed ? [...found.cdTargets] : null;
  return { eligible: true, reason: `the compound read-only form (${found.programs.join(", ")}) touching only ${names.length ? names.map(name => JSON.stringify(name || ".")).join(", ") : "nothing"} of the registered packet`
    + (cdAssumed ? ` (its cd to ${cdAssumed.map(target => JSON.stringify(target)).join(", ")} taken to succeed)` : ""),
    programs: found.programs, reads: names, directories: [...found.directories].sort(), ...(cdAssumed ? { cdAssumed } : {}) };
}

/**
 * A shell call that does not have the strict form (owner decision D1 (b′)): clean when it has the compound read-only form
 * (compoundPacketShellRead), with what it touched for the channel difference packet_shell_read_unverified: its output is not
 * compared with the registered packet, so the record says only that it was shown (result "shown"), failed ("failed"; the failure
 * is not contamination here, unlike a failed strict read: this form's output is not compared either way, and a failure a
 * trailing "; true" would hide tells nothing more), was a denial or a hook's text ("operator_input", counted as operator input
 * by the audit), or has no result ("no_result"). A call that is a compound read only when its cd succeeds (cdAssumed, v8) and
 * whose result shows Bash's error for that cd ("cd: <target>: …") is contamination: what followed ran in the author's directory.
 * Anything else is contamination (rule shell).
 */
function compoundShellReadConformity(use, result, packetDir, registered, { files = null, strictReason = null } = {}) {
  const input = use.input && typeof use.input === "object" ? use.input : {};
  const tool = use.name, command = input.command;
  const form = compoundPacketShellRead(command, packetDir, { tool, registered, files, background: input.run_in_background === true });
  if (!form.eligible) return { clean: false, rule: "shell", reason: `${tool} is not a packet read of the strict form (${strictReason}) nor of the compound read-only form (${form.reason})` };
  const failedCd = typeof result?.text === "string" ? (form.cdAssumed ?? []).find(target => new RegExp(`\\bcd: ${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: `).test(result.text)) : undefined;
  if (failedCd !== undefined) return { clean: false, rule: "shell", reason: `${tool} is a compound read only when its cd into the packet succeeds, and its output shows that the cd to `
    + `${JSON.stringify(failedCd)} failed: the commands after it ran in the author's own directory, so what they touched is not established` };
  const shown = !result ? "no_result" : result.isError ? (operatorToolResultKind(result.text) ? "operator_input" : "failed") : "shown";
  return { clean: true, compoundRead: { tool, command, programs: form.programs, reads: form.reads, directories: form.directories, check: "none", result: shown,
    ...(form.cdAssumed ? { cdAssumed: form.cdAssumed } : {}) } };
}

/** Every string inside a value (object keys excluded). */
function strings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, out);
  else if (value && typeof value === "object") for (const item of Object.values(value)) strings(item, out);
  return out;
}

/** The forms in which the canary can show: token, full path, path below the repository, file name. */
export function canaryNeedles(canary) {
  const needles = new Set([canary.token.toLowerCase(), searchForm(canary.path), pathsOf(canary.path).basename(canary.path).toLowerCase()]);
  if (canary.repositoryRelative) needles.add(searchForm(canary.repositoryRelative));
  return [...needles].filter(Boolean);
}

/**
 * The strings of an assistant block the canary is looked for in: a text block's text, a thinking block's thinking, and every
 * string of any other block (a server tool's call or result, for example) except a thinking signature and a redacted thinking
 * block's encrypted data; a tool_use block's input is checked as a tool input.
 */
function blockStrings(block) {
  if (!block || typeof block !== "object") return [];
  if (block.type === "tool_use" || block.type === "redacted_thinking") return [];
  if (block.type === "text") return [String(block.text ?? "")];
  if (block.type === "thinking") return [String(block.thinking ?? "")];
  return strings(block);
}

/** Where the canary shows in a parsed transcript and its answer (never the canary contents). */
export function canaryTouches(parsed, canary, answerText = "") {
  if (!canary) return [];
  const needles = canaryNeedles(canary);
  const hits = [];
  const check = (where, texts) => { for (const text of texts) { const form = searchForm(text); const needle = needles.find(item => form.includes(item)); if (needle) { hits.push({ where, form: needle === needles[0] ? "token" : "path or name" }); return; } } };
  for (const use of parsed.toolUses) check(`tool input ${use.name} (${use.id})`, strings(use.input));
  // Claude Code's wire copies of the tool inputs (record.wireToolInputs), which are not always the recorded inputs.
  for (const item of parsed.wireToolInputs ?? []) check(`wire tool inputs (line ${item.line})`, strings(item.value));
  for (const [id, result] of parsed.toolResults) check(`tool result ${id}`, [result.text, ...strings(result.structured ?? null)]);
  for (const message of parsed.assistantMessages) check(`assistant message ${message.id}`, message.blocks.flatMap(blockStrings));
  // What reached the author as a user message: its opening messages, later messages, and isMeta messages (for example
  // a message another session sent it); material the application never sent can carry the canary too. So can text next to
  // a tool result and any attachment (a changed file Claude Code shows, a queued command, a hook's context).
  for (const item of parsed.openingUserTexts ?? []) check(`user message (line ${item.line})`, [String(item.text ?? "")]);
  for (const item of parsed.laterUserTexts ?? []) check(`later user message (line ${item.line})`, [String(item.text ?? "")]);
  for (const item of parsed.metaUserMessages ?? []) check(`isMeta user message ${item.kind} (line ${item.line})`, [String(item.text ?? "")]);
  for (const item of parsed.toolResultSideTexts ?? []) check(`text next to a tool result (line ${item.line})`, [String(item.text ?? "")]);
  for (const item of parsed.attachmentRecords ?? []) {
    check(`attachment ${item.type} (line ${item.line})`, strings(item.attachment));
    // v11 (M10b step 0 review fix 1): the rendering Claude Code stored on the record (rendered, renderedInHumanTurn), which it
    // replays to the model instead of rendering the attachment again; one not made from the recorded attachment (a resumed or
    // edited transcript) would otherwise reach the author unseen by this scan.
    for (const stored of item.renderedContent ?? []) check(`attachment ${item.type} ${stored.field} (line ${item.line})`, strings(stored.value));
  }
  // v9 (H4): the summary Claude Code put in place of the author's context when it compacted it.
  for (const item of parsed.compactions ?? []) if (item.kind === "summary") check(`context compaction summary (line ${item.line})`, [String(item.text ?? "")]);
  check("answer", [answerText]);
  return hits;
}

/**
 * What reached the author besides its tool calls, the request and Claude Code's own context: an attachment whose type is
 * not Claude Code's own context (CONTEXT_ATTACHMENT_TYPES) and an assistant block of a type the audit does not read
 * (transcripts.mjs ASSISTANT_BLOCK_TYPES; for example a server tool's call and result, which run outside the tool calls the
 * audit judges). Each is contamination: an edited_text_file attachment for a packet path shows that a packet file the author
 * had read changed while it ran (registered_packet); any other is content Claude Code put before the author (attachment,
 * assistant_block). Entries as toolContamination makes them (tool, id, rule, reason). v11: a credential_org is Claude Code's own
 * context only in the one shape it writes (transcripts.mjs isContextAttachment); in any other its entry names what is wrong with it
 * (defects), never its value.
 */
export function contextContamination(parsed, packetDir) {
  const out = [];
  for (const item of parsed.attachmentRecords ?? []) {
    if (isContextAttachment(item)) continue;
    if (item.type === CREDENTIAL_ORG_TYPE) {
      const defects = Array.isArray(item.credentialOrgDefects) && item.credentialOrgDefects.length ? item.credentialOrgDefects : credentialOrgDefects(item);
      out.push({ tool: `(attachment ${item.type})`, id: `line ${item.line}`, rule: "attachment", defects: defects.map(defect => defect.code),
        reason: `a credential_org attachment reached the author (line ${item.line}) that is not of the one shape Claude Code writes (an object of exactly type and organizationUuid, `
          + `the organization id a canonical UUID, no rendered content, the transcript's first organization): ${defects.length ? defects.map(defect => defect.detail).join("; ") : "it was not judged by parseTranscript"}` });
      continue;
    }
    const file = typeof item.attachment?.filename === "string" ? item.attachment.filename : null;
    const inPacket = Boolean(packetDir) && absolute(file) && within(packetDir, file);
    out.push({ tool: `(attachment ${item.type})`, id: `line ${item.line}`, rule: inPacket ? "registered_packet" : "attachment",
      reason: inPacket ? `Claude Code showed the author a change of ${JSON.stringify(packetName(packetDir, file))} (an ${item.type} attachment at line ${item.line}): the packet was not as registered while the author ran`
        : `an ${item.type} attachment reached the author (line ${item.line}): content Claude Code put before it that is not its own context (only ${[...CONTEXT_ATTACHMENT_TYPES].join(", ")} are, `
          + `and ${CREDENTIAL_ORG_TYPE} in its one shape)` });
  }
  for (const block of parsed.unknownBlocks ?? [])
    out.push({ tool: `(assistant ${block.type} block)`, id: `${block.message} line ${block.line}`, rule: "assistant_block",
      reason: `the assistant message ${block.message} has a ${block.type} block (line ${block.line}): only text, thinking, redacted_thinking and tool_use blocks are read, so a server tool's call or result, or any other block, is contamination` });
  return out;
}

/**
 * Claude Code's whole-result notices of a Read that showed no line (audit rules v16, H3): the file unchanged since the author's last Read of
 * it (2.1.181 to 2.1.309; 2.1.309's program text, the result of file_unchanged), the file empty, and the file shorter than the offset the call
 * gave (both 2.1.309's program text, the result of a text file; every one seen in the transcripts under C:\Users\userx\.claude\projects on
 * 2026-10-29, 12, 10 and 13 times, has exactly these texts). Nothing else is a notice: another text is lines.
 */
export const READ_UNCHANGED_NOTICE = "Wasted call \u2014 file unchanged since your last Read. Refer to that earlier tool_result instead.";
export const READ_EMPTY_NOTICE = "<system-reminder>Warning: the file exists but the contents are empty.</system-reminder>";
const READ_SHORTER_NOTICE = /^<system-reminder>Warning: the file exists but is shorter than the provided offset \((\d+)\)\. The file has (\d+) lines\.<\/system-reminder>$/;
/**
 * A numbered line of a Read result: "N<TAB>text", the arrow form of older versions, or "N:text". v16 (H3): the text is anything but a line
 * break; v15's "(.*)$" did not match a line holding a lone CR, U+2028 or U+2029 or ending with a CR, so such a line was neither compared nor
 * counted. v16 (M287 part A review): 2.1.309's got() puts ":" after every line number instead of a tab when the server-side gate
 * tengu_tab_read_sep is on and a line of the shown content starts with a tab (got: `s = tabAware && (e.startsWith("\t") || e.includes("\n\t"))
 * ? ":" : "\t"`; Claude Code's own parser reads /^\s*\d+[\u2192\t:](.*)$/ and its Read prompt says "a single separator (a tab or `:`)"). The
 * line is compared with the registered line all the same, so nothing is loosened; without it every Read of a packet file with a tab-led line
 * (tab-indented LaTeX, TSV) would show no numbered line and be unverifiable_tool_result while the gate is on.
 */
const READ_RESULT_LINE = /^\s*(\d+)(?:\t|\u2192|:)([^\n]*)$/;

/**
 * The shape of a Read result (audit rules v16, H3): annotation, one of Claude Code's whole-result notices ({ kind: "unchanged" | "empty" } or
 * { kind: "shorter_than_offset", offset, totalLines }), or null; lines, line number -> text of its first showing; unnumbered, the result
 * lines (1-based) without a number; duplicates, the later showings of a line number ({ number, text, resultLine }). A notice is recognized
 * only as the whole result; the empty text is one line without a number.
 */
export function readResultShape(text) {
  const value = String(text ?? "");
  const notice = annotation => ({ annotation, lines: new Map(), unnumbered: [], duplicates: [] });
  if (value === READ_UNCHANGED_NOTICE) return notice({ kind: "unchanged" });
  if (value === READ_EMPTY_NOTICE) return notice({ kind: "empty" });
  const shorter = READ_SHORTER_NOTICE.exec(value);
  if (shorter) return notice({ kind: "shorter_than_offset", offset: Number(shorter[1]), totalLines: Number(shorter[2]) });
  const lines = new Map(), unnumbered = [], duplicates = [];
  value.split("\n").forEach((line, index) => {
    const match = READ_RESULT_LINE.exec(line);
    if (!match) { unnumbered.push(index + 1); return; }
    const number = Number(match[1]);
    if (lines.has(number)) duplicates.push({ number, text: match[2], resultLine: index + 1 }); else lines.set(number, match[2]);
  });
  return { annotation: null, lines, unnumbered, duplicates };
}

/** Line number and text of each line a Read result shows (its first showing; readResultShape). */
export function readResultLines(text) {
  return readResultShape(text).lines;
}

const plain = text => text.replace(/\r$/, "");
function ranges(numbers) {
  const out = [];
  for (const number of numbers) {
    const last = out.at(-1);
    if (last && last[1] === number - 1) last[1] = number; else out.push([number, number]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`));
}

/** How the coverage names the shell reads of the request's text (audit rules v12, M10b H6). */
export const SHELL_READ_RANGES_NOTE = "shell-read ranges (output not compared)";
/** The packet files holding the request's text, whose shown lines map to lines of request.txt. */
const REQUEST_TEXT_FILE = name => name === "request.txt" || name === "request.wrapped.txt" || /^parts\/part-\d{3,}\.txt$/.test(name);
/** A line count of head or tail (-n N, -nN, -N, --lines=N; head -n -N all but the last N; tail -n +K from line K), or null. */
function lineCountOption(args, program) {
  let value = null;
  const operands = [];
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (word === "-n" || word === "--lines") { value = args[index + 1] ?? null; index += 1; continue; }
    if (/^--lines=/.test(word)) { value = word.slice("--lines=".length); continue; }
    if (/^-n.+/.test(word)) { value = word.slice(2); continue; }
    if (/^-\d+$/.test(word)) { value = word.slice(1); continue; }
    if (program === "tail" && /^\+\d+$/.test(word) && value === null && !operands.length) { value = word; continue; }
    if (/^-(q|v|-quiet|-silent|-verbose)$/.test(word)) continue;
    if (word.startsWith("-") && word !== "-") return { error: `${program} ${word} is not a line count this reading follows` };
    operands.push(index);
  }
  if (value === null) return { count: { kind: "first", n: 10 }, operands };
  if (program === "tail" && /^\+\d+$/.test(value)) return { count: { kind: "from", n: Number(value.slice(1)) }, operands };
  if (program === "head" && /^-\d+$/.test(value)) return { count: { kind: "allBut", n: Number(value.slice(1)) }, operands };
  if (!/^\d+$/.test(value)) return { error: `${program} has the line count ${JSON.stringify(value)}, which this reading does not follow` };
  return { count: { kind: program === "head" ? "first" : "last", n: Number(value) }, operands };
}
/** The shown lines after head or tail (lineCountOption): a list of line numbers of the file. */
function applyLineCount(lines, count) {
  if (count.kind === "first") return lines.slice(0, count.n);
  if (count.kind === "allBut") return count.n ? lines.slice(0, Math.max(0, lines.length - count.n)) : lines;
  if (count.kind === "from") return lines.slice(Math.max(0, count.n - 1));
  return count.n ? lines.slice(-count.n) : [];
}
/** The line ranges of a sed -n script of p commands only ("A,Bp", "Ap", "$p", "A,$p", separated by ; or line breaks), or null. */
function sedPrintRanges(script) {
  const out = [];
  for (const raw of String(script).split(/[;\n]/)) {
    const item = raw.trim();
    if (!item) continue;
    const match = /^(\d+|\$)(?:\s*,\s*(\d+|\$))?\s*p$/.exec(item);
    if (!match) return null;
    out.push([match[1], match[2] ?? match[1]]);
  }
  return out.length ? out : null;
}
/** The shown lines of a sed -n print of the given lines (sedPrintRanges; $ is the last of them). */
function applySedRanges(lines, ranges) {
  const at = value => (value === "$" ? lines.length : Number(value));
  return lines.filter((_line, index) => ranges.some(([a, b]) => index + 1 >= at(a) && index + 1 <= Math.max(at(a), at(b))));
}
/**
 * An awk program that only selects lines by NR and prints each whole: the condition (NR>=A && NR<=B, NR>A && NR<B, NR==A, NR<=B,
 * NR>=A and the like, or the range NR==A,NR==B) and an action that prints $0, alone or after NR and quoted text ("{print}", "{print
 * $0}", '{print NR": "$0}'), or none. { select(n) } for such a program, { filtered: true } for an action that prints something else
 * or a pattern that is not NR's, null for one this reading does not follow.
 */
function awkLineSelection(program) {
  const match = /^\s*([^{}]*?)\s*(\{[^{}]*\})?\s*$/.exec(program);
  if (!match) return null;
  const [, condition, action] = match;
  const printsWhole = !action || /^\{\s*print\s*;?\s*\}$/.test(action) || /^\{\s*print\s+(?:(?:NR|"[^"$\\]*")\s*,?\s*)*\$0\s*;?\s*\}$/.test(action);
  if (!condition) return printsWhole ? { select: () => true } : { filtered: true };
  const range = /^NR\s*==\s*(\d+)\s*,\s*NR\s*==\s*(\d+)$/.exec(condition);
  if (range) return printsWhole ? { select: n => n >= Number(range[1]) && n <= Number(range[2]) } : { filtered: true };
  const tests = [];
  for (const part of condition.split("&&")) {
    const test = /^\s*NR\s*(>=|<=|==|>|<)\s*(\d+)\s*$/.exec(part);
    if (!test) return /\bNR\b/.test(condition) ? null : { filtered: true };
    tests.push([test[1], Number(test[2])]);
  }
  const holds = n => tests.every(([op, value]) => (op === ">=" ? n >= value : op === "<=" ? n <= value : op === "==" ? n === value : op === ">" ? n > value : n < value));
  return printsWhole ? { select: holds } : { filtered: true };
}

/**
 * Audit rules v12 (M11a part B, M10b H6): the lines of the request's text files (request.txt, request.wrapped.txt, the parts) that
 * the author's clean shell reads showed, as parsed from the Bash command itself: each pipeline whose first command reads one such file
 * by lines (cat, head and tail with a line count, sed -n with p commands, awk selecting by NR and printing each line whole; grep shows
 * only matching lines), then narrowed by head, tail or sed -n after a pipe (cat -n and nl change nothing), is shown "full"; cut -c or
 * -b after it cuts its columns ("columns_cut"); any other program after it (grep, awk with a pattern, sort, wc, …) shows only what
 * it filtered ("filtered"). A read whose result is a saved output shows only a preview ("preview"); a failed one shows nothing
 * ("failed"). A cd alone in its pipeline moves the working directory for the relative paths after it. The output of a compound read is
 * not compared with the registered text (check "not compared"; a strict read's is: "compared"), so these ranges are reported apart from
 * the Read coverage, never counted in it. PowerShell commands and commands this reading does not follow are listed as unparsed.
 * Within v12 before any audit was written with it (M11a review fix, batch 8): a pipeline one of whose commands sends its standard output
 * to /dev/null (>/dev/null or 1>/dev/null, allowed in the compound form since v8) shows nothing of what it read ("discarded"); and a
 * pipeline that would show its lines whole is "full" only when the tool result holds the text of each of them, in order (firstLineNotShown;
 * the first line it does not hold is notInOutput, and the read is "unverified"). Only "full" lines are read via shell.
 */
function shellReadRanges(reads, { parsed, packetDir, registered, files, requestText, manifest }) {
  const out = [], unparsed = [];
  if (!reads.length) return { reads: out, unparsed };
  const layout = packetLayout(packetDir, registered, files);
  const lineCount = name => splitLines(layout.texts.get(name) ?? "").length;
  for (const read of reads) {
    const use = parsed.toolUses.find(item => item.id === read.id);
    const result = parsed.toolResults.get(read.id);
    const command = typeof use?.input?.command === "string" ? use.input.command : "";
    const where = { id: read.id, line: read.line ?? use?.line ?? null, tool: read.tool ?? use?.name ?? null, check: read.check };
    if (where.tool !== "Bash") { unparsed.push({ ...where, reason: "the line ranges of a PowerShell command are not parsed" }); continue; }
    const lexed = bashTokens(command);
    const structure = lexed.error ? null : compoundStructure(lexed.tokens);
    if (!structure || structure.error) { unparsed.push({ ...where, reason: lexed.error ?? structure?.error ?? "not read" }); continue; }
    const display = !result ? "no_result" : result.isError ? "failed" : String(result.text).startsWith("<persisted-output>") ? "preview" : null;
    let cwd = OUTSIDE;
    for (const list of structure.lists) for (const pipeline of list) {
      const [first, ...rest] = pipeline.commands;
      const words = first.words.filter(word => !word.procsub && !word.assignment);
      const program = words[0]?.text ?? "";
      const args = words.slice(1);
      const resolve = word => resolvePacketPath(pathCharacters(word, { tool: "Bash" }), cwd, layout, "Bash");
      if (program === "cd" && pipeline.commands.length === 1) {
        const target = args.length === 1 ? resolve(args[0]) : null;
        if (target?.names?.length === 1 && layout.directories.has(target.names[0])) cwd = target.names[0];
        continue;
      }
      if (!["cat", "head", "tail", "sed", "awk", "grep", "egrep", "fgrep"].includes(program)) continue;
      const texts = args.map(word => word.text);
      let operandIndexes, shown = null, filtered = ["grep", "egrep", "fgrep"].includes(program), problem = null;
      if (program === "cat") operandIndexes = texts.flatMap((text, index) => (text.startsWith("-") && text !== "-" ? [] : [index]));
      else if (program === "head" || program === "tail") {
        const option = lineCountOption(texts, program);
        if (option.error) problem = option.error; else { operandIndexes = option.operands; shown = lines => applyLineCount(lines, option.count); }
      } else if (program === "sed") {
        const scripts = texts.filter(text => !text.startsWith("-"));
        const ranges = texts.includes("-n") && texts.filter(text => text.startsWith("-")).every(text => text === "-n") ? sedPrintRanges(scripts[0] ?? "") : null;
        if (!ranges || scripts.length !== 2) problem = "a sed script other than -n with p commands of line numbers and one file";
        else { operandIndexes = [texts.indexOf(scripts[1])]; shown = lines => applySedRanges(lines, ranges); }
      } else if (program === "awk") {
        const programs = texts.filter(text => !text.startsWith("-"));
        const selection = texts.some(text => text.startsWith("-")) || programs.length !== 2 ? null : awkLineSelection(programs[0]);
        if (!selection) problem = "an awk program other than one selecting lines by NR and printing them";
        else { operandIndexes = [texts.indexOf(programs[1])]; if (selection.filtered) filtered = true; else shown = lines => lines.filter(selection.select); }
      } else operandIndexes = texts.flatMap((text, index) => (text.startsWith("-") ? [] : [index])); // grep: the pattern resolves to no packet file
      const targets = (operandIndexes ?? []).map(index => resolve(args[index])).flatMap(item => item.names ?? []);
      const target = targets.filter(REQUEST_TEXT_FILE);
      if (!target.length) continue;
      if (problem || targets.length !== 1) { unparsed.push({ ...where, file: target.join(", "), reason: problem ?? "more than one file in one command (their lines are numbered together)" }); continue; }
      const file = target[0];
      let lines = Array.from({ length: lineCount(file) }, (_value, index) => index + 1);
      if (shown) lines = shown(lines);
      let columnsCut = false;
      for (const next of rest) {
        const nextWords = next.words.map(word => word.text);
        const [name, ...nextArgs] = nextWords;
        if (name === "cat" || name === "nl") continue;
        if (name === "cut" && nextArgs.some(text => /^(-[cb]|--characters|--bytes)/.test(text))) { columnsCut = true; continue; }
        if (name === "head" || name === "tail") {
          const option = lineCountOption(nextArgs, name);
          if (!option.error && option.operands.length === 0) { lines = applyLineCount(lines, option.count); continue; }
        }
        if (name === "sed" && nextArgs.length === 2 && nextArgs[0] === "-n") {
          const ranges = sedPrintRanges(nextArgs[1]);
          if (ranges) { lines = applySedRanges(lines, ranges); continue; }
        }
        filtered = true;
      }
      // Review fix, batch 8: standard output sent to /dev/null by any command of the pipeline reaches no one; >/dev/stdout still shows.
      const discarded = pipeline.commands.some(item => item.redirs.some(redir => redir.fd === 1 && redir.target === "null"));
      let shownAs = display ?? (discarded ? "discarded" : filtered ? "filtered" : columnsCut ? "columns_cut" : "full");
      const notInOutput = shownAs === "full" ? firstLineNotShown(result.text, layout.texts.get(file), lines) : null;
      if (notInOutput !== null) shownAs = "unverified";
      out.push({ ...where, file, lines: ranges(lines), display: shownAs, ...(notInOutput !== null ? { notInOutput } : {}), shownLines: lines,
        requestLines: requestLinesOf(file, lines, { requestText, manifest }) });
    }
  }
  return { reads: out, unparsed };
}
/**
 * Review fix, batch 8 (audit rules v12): the first of a read's shown lines (line numbers of the file) whose text the tool result does
 * not hold, looked for in order from where the one before it was found; null when it holds them all. Each line is looked for without
 * its surrounding blanks and line end (a line number cat -n or nl puts before it does not matter); a line that is blank is not looked for.
 * This shows only that the output holds those texts, not that it holds nothing else.
 */
function firstLineNotShown(output, fileText, shownLines) {
  const lines = splitLines(fileText ?? "");
  const text = String(output ?? "");
  let at = 0;
  for (const number of shownLines) {
    const wanted = (lines[number - 1]?.content ?? "").trim();
    if (!wanted) continue;
    const found = text.indexOf(wanted, at);
    if (found < 0) return number;
    at = found + wanted.length;
  }
  return null;
}
/** The request.txt lines (as ranges) that lines of a request text file hold (a wrapped view or part line: the line it is a segment of). */
function requestLinesOf(file, lines, { requestText, manifest }) {
  if (file === "request.txt") return ranges(lines);
  const { view } = viewMap(requestText);
  const offset = file === "request.wrapped.txt" ? 0 : ((manifest.parts ?? []).find(part => part.file.toLowerCase() === file)?.viewLines?.[0] ?? 1) - 1;
  return ranges([...new Set(lines.map(n => view[offset + n - 1]?.line).filter(Boolean))].sort((a, b) => a - b));
}

/**
 * Reading coverage: a line of request.txt is read when a Read result returned it whole (from request.txt),
 * or returned every one of its segments (from request.wrapped.txt or a part). A line the Read tool cut
 * short does not count. Grep output does not count as reading. Audit rules v12 (M10b H6): the lines the author's clean shell reads
 * showed are reported apart (shellReads, shellReadRanges: output not compared, never counted as read), and of the lines Read did
 * not return whole, those shown whole by such a read (every segment) are readViaShellRanges and the rest notReadRanges.
 * shellReads: the clean shell reads of the author ({ id, line, tool, check }).
 */
export function readCoverage({ parsed, packetDir, requestText, manifest, shellReads = [], registered = null, files = null }) {
  const { lines, view } = viewMap(requestText);
  const whole = new Set();
  const segments = lines.map(() => new Set());
  const reads = [];
  const partByName = new Map((manifest.parts ?? []).map(part => [part.file.toLowerCase(), part]));
  for (const use of parsed.toolUses) {
    if (use.name !== "Read" || !absolute(use.input?.file_path) || !within(packetDir, use.input.file_path)) continue;
    const result = parsed.toolResults.get(use.id);
    const relative = pathsOf(packetDir) === path.win32 ? packetName(packetDir, use.input.file_path)
      : path.posix.relative(path.posix.resolve(packetDir), path.posix.resolve(use.input.file_path));
    if (!result || result.isError) { reads.push({ file: relative, returnedLines: 0, error: true }); continue; }
    const returned = readResultLines(result.text);
    let matched = 0;
    if (relative === "request.txt") {
      for (const [number, text] of returned) if (lines[number - 1] && plain(lines[number - 1].content) === plain(text)) { whole.add(number); matched += 1; }
    } else if (relative === "request.wrapped.txt" && manifest.wrapped) {
      for (const [number, text] of returned) { const entry = view[number - 1]; if (entry && plain(entry.text) === plain(text)) { segments[entry.line - 1].add(entry.segment); matched += 1; } }
    } else if (partByName.has(relative)) {
      const part = partByName.get(relative), offset = part.viewLines[0] - 1, count = part.viewLines[1] - part.viewLines[0] + 1;
      for (const [number, text] of returned) {
        if (number < 1 || number > count) continue;
        const entry = view[offset + number - 1];
        if (entry && plain(entry.text) === plain(text)) { segments[entry.line - 1].add(entry.segment); matched += 1; }
      }
    }
    reads.push({ file: relative, returnedLines: returned.size, matchedLines: matched });
  }
  const segmentCount = new Map(view.map(entry => [entry.line, entry.segments]));
  const missing = [];
  lines.forEach((_line, index) => { const number = index + 1; if (!whole.has(number) && segments[index].size < (segmentCount.get(number) ?? 1)) missing.push(number); });
  // v12 (H6): what the author's clean shell reads showed, apart; a line Read did not return whole but a full shell display showed whole
  // (every segment) is read via shell, never counted as read.
  const shell = registered instanceof Map && shellReads.length ? shellReadRanges(shellReads, { parsed, packetDir, registered, files, requestText, manifest }) : { reads: [], unparsed: [] };
  const shellWhole = new Set();
  const shellSegments = lines.map(() => new Set());
  for (const read of shell.reads) {
    if (read.display !== "full") continue;
    const offset = read.file === "request.txt" ? null : read.file === "request.wrapped.txt" ? 0 : ((manifest.parts ?? []).find(part => part.file.toLowerCase() === read.file)?.viewLines?.[0] ?? 1) - 1;
    for (const number of read.shownLines) {
      if (offset === null) { shellWhole.add(number); continue; }
      const entry = view[offset + number - 1];
      if (entry) shellSegments[entry.line - 1].add(entry.segment);
    }
  }
  const viaShell = missing.filter(number => shellWhole.has(number) || shellSegments[number - 1].size >= (segmentCount.get(number) ?? 1));
  const viaShellSet = new Set(viaShell);
  const notRead = missing.filter(number => !viaShellSet.has(number));
  return { totalLines: lines.length, coveredLines: lines.length - missing.length, complete: missing.length === 0, missingRanges: ranges(missing), reads,
    shellReads: { note: SHELL_READ_RANGES_NOTE, reads: shell.reads.map(({ shownLines, ...read }) => ({ ...read, shownLineCount: shownLines.length })), unparsed: shell.unparsed },
    readViaShellRanges: ranges(viaShell), notReadRanges: ranges(notRead) };
}
