# Common texts

Markdown texts shared by stage requests, named `<name>.md`.
`tools/lightweight/build-flow.mjs` compiles them into the generated flow module
and the prompt export. `{{name}}` marks a value the engine fills in when it
composes a request; an unknown or unfilled name is an error, never an empty
string. A text uses only the values it names. This README is not compiled.

## Duty blocks (one file per charter duty; wired in `definition.json` `commonBlocks`)

`commonBlocks.stages.<stageId>` lists, in order, the duty blocks a request of
that stage carries after the stage task text; `commonBlocks.wrapUpRequests`
lists the blocks a wrap-up request (no tools, `plan.wrapUpReason` set) carries
in addition. Presence of each listed block in the actual request is the
mechanical prompt-bearing check (charter 12); nothing in them is read back from
answers.

| Block | Charter duty | Placeholders (filled by the engine) | Sent to |
| --- | --- | --- | --- |
| `honesty` | 5 reading honesty; 7 unavailable material and rule order; 8 honesty (claims match material, neither overstated nor understated; provenance of extracted values, model-given inputs, not executed, user-provided, post-hoc criteria); 2 reproduction and negative result; 3 non-applicable stage | none | every stage |
| `science-floor` | 3.1, all five items | none | every stage |
| `increment` | 3.2 value depends first on the increment; increment statement; nature of the candidates and of the selected direction; 2 result position (three aspects, examples only); gap to the desired submission potential | none | idea_generation onward |
| `writing-honesty` | 8 manuscript duties: manuscript form, research report is a manuscript form, complete draft contents, no new claims beyond synthesis, numbers from output files, positioning roles | none | manuscript_draft .. final_report |
| `review-criteria` | 8.1 criteria, mechanical checks by program, convention consistency, what was actually checked, earlier adverse findings, review mode | none | derivation_review, computation_review, manuscript_review, journal_fit_review |
| `revisions` | 9.3 the user goal record is the user's instruction, and the model says whether it follows each addition and why; 6 current-stage revision, withdrawn claims, narrowing vs change of topic, anchor; 8.1 post-review changes listed by the modifying stage | none | every stage |
| `format` | 4 Markdown + LaTeX, manuscripts in Markdown or REVTeX + BibTeX delivered as manuscript files (definition 0.8.0, M13a), optional headings and separators, missing-part behaviour; 5 research note contents; 6 issues and revisions contents | none | every stage |
| `capabilities` | 5 and 9.3 truthful statement of what the request can do | `toolStatement`: the filled `tools-offered` or `tools-not-offered` text for the actual tool set | every stage |
| `budget` | 9.2 remaining budget, writing reserve (released stage by stage, never a limit on a stage) and priority of supplementary work; 6 bounded supplements | none since flow 1.5.0 (M287 part B, F2): the block says that the remaining budget and the writing reserve are stated in the last section `request-status`, which carries the two values (until 1.4.18 the block carried `remainingBudget` and `writingReserve` itself) | every stage |
| `wrapup` | 6 wrap-up: no tools, deliver from existing material, list unfinished work | none | wrap-up requests |

## Engine templates (names referenced by `server/src/lightweight/request.ts`)

| Text | Placeholders | Note |
| --- | --- | --- |
| `tools-offered` | `toolRequests`, `toolList`, `rulePrompts` | tests pin "## Tools offered in this request" and "Available tools:"; since flow 1.5.0 (F2) it says that the supplementary rounds used are stated in the last section `request-status` (until 1.4.18 it carried `roundsUsed` and `roundCap` itself) |
| `tools-not-offered` | `reason` | tests pin "No tools are offered in this request." |
| `wrap-up` | none (the reason sentence is in `tools-not-offered`, just above it) | heading "## Wrap-up" identifies wrap-up requests in tests; the duty text is `wrapup` |
| `delivery-format` | `researchNote`, `issuesAndRevisions`, `fileStart`, `fileEnd`, `manuscriptFile`, `fileNamePrompt`, `splicePrompt`, `lineEndingPrompt` | separator glossary; the optional-and-missing rules are in `format` |
| `continuation` | `reason`, `number`, `limit` | tests pin "## Continuation" and "This is continuation N of at most M." |
| `reason-*` | as in the files | one sentence each, used as `reason` above; `reason-budget-reserve` has one value, `detail` (M12a part B): for each budget item whose remaining budget is below the part of its writing reserve still kept, what remains and what is kept for which stages, recorded with the wrap-up request (`meta.json` `wrapUpDetail`) and given unchanged with each continuation of its answer |
| `previous-request` | `account` | "## Previous request of this stage"; `account` is one of the `previous-*` sentences below (charter 5: why the last request of the stage did not complete) |
| `previous-rejected-for-length`, `previous-not-processed` | `callId`, `detail` | `detail`: " (HTTP n)", " by the transport guard" or empty; the provider's error text is never forwarded (it may echo a credential) |
| `previous-not-sent`, `previous-cut-off`, `previous-outcome-unknown` | `callId`; `finishReason`; `resolution` ("; the user chose <exit>" or empty) | facts of the call record only |
| `previous-author-no-answer` | `callId` | A bound cooperative worker terminated without an accepted answer; this says neither that upstream work was unprocessed nor that token/cost usage was zero. |
| `previous-materials-listed` | none | added after a length rejection only when the request has a listing of materials not provided complete |
| `materials-listing` | `readHow`, `listing` | "## Materials not provided complete in this request" and its lines |
| `materials-read-with-tool`, `materials-no-read-tool` | none | `readHow`: with a tool that reads task files (`read_file`), or without one |
| `materials-sources-grouped` | `fileCount`, `whereFull` | flow 1.5.0 (M287 part B, F4): in the listing of materials not provided complete, after the lines that stay as they are, the text before the source files under `sources/` grouped by directory (`fileCount`: "1 file" or "N files"); `whereFull` is `materials-sources-read` or `materials-sources-no-read`, followed by `materials-sources-list` when the request offers `list_files` |
| `materials-sources-read`, `materials-sources-no-read` | none | flow 1.5.0 (F4): where the line each grouped file has without the grouping is kept (the note of its entry in `calls/<callId>/inputs.json`, named so, with the call of the section This request: M287 part B review fix, the literal call id stays in `request-status` alone, so two compositions of the same state differ only in the call line), with `read_file` (`find` set to the path shows the lines that name the file, with their numbers), or, in a request without a reading tool (a wrap-up), that those lines cannot be read from it |
| `materials-sources-list` | none | flow 1.5.0 (F4): with `list_files` offered, that it gives the origin of each file of a directory |
| `level-two-by-path` | none | the level-two heading's text when every level-two material goes by path |
| `anchor-same-as-note` | `notePath`, `sha256` | the anchor that has the bytes of the current research note (the note is sent once) |
| `linked-run` | `originTaskId`, `boundaryNumber`, `boundaryLabel`, `inheritanceList` | M10a part B (0.5.0): level one of the requests of a linked run's first stage (no delivery of the run yet), followed by the inheritance list; later requests list the inheritance list at level three by path |
| `local-records` | `summary` | M11a: every request, after the level-three materials: where the application's own records are (calls, file registry, tool rounds and receipts, program runs); `summary` says where the records summary of this request is (Derivation Review, Computation Review, Evidence Synthesis, the manuscript stages and Final Report), that it could not be generated and why, or that the records go by path |
| `next-stage`, `last-stage` | `nextStage` (next-stage only) | M11a (definition 0.6.0; M10b P1): the second line of every request, after the line that names the stage: the next navigator stage by number, label and id, or (Final Report) that there is none; a fact of the flow, asking nothing |
| `request-status` | `callId`, `continues`, `roundsUsed`, `roundCap`, `remainingBudget`, `writingReserve` | flow 1.5.0 (M287 part B, F2): the last section of every request, "## This request", after the listing of materials not provided complete and the saved-read directory: the call (`continues`: " This request continues the answer of call <id>." for a continuation, else empty; until 1.4.18 this was line 5), "Supplementary rounds used in this stage: N of M." (tests pin it) and the remaining budget and writing reserve with the values `budget` had (charter 9.2: moved, not removed). What changes with every request of a stage is here, so consecutive requests of a stage share their bytes up to the first new tool round; the request's `inputs.json` records `requestLayout: 2` (absent: the earlier layout) |
| `records-summary-at-end` | none | flow 1.5.0 (F2): in the stages that carry a records summary, the level-two text that says where the summary generated for this request is: after the figures of `request-status`, still a level-two material (its header names the call and the time, so it no longer sits among the level-two materials before the tool rounds; `local-records` names no path for it either). Emitted only when the summary's text is there; a summary that goes by path (paths shape, a declared-limit walk, a review summary over its residency bound) is a "by path" line of the listing, and `local-records`' `summary` names both places (M287 part B review fix) |

## Composition (definition 0.1.0; `server/src/lightweight/request.ts`)

After the stage task text: the blocks of `commonBlocks.stages.<stageId>` in
order, with `delivery-format` directly after `format` and `capabilities`
filled with `toolStatement` = `tools-offered` or `tools-not-offered`. In a
wrap-up request, `wrap-up` then the `commonBlocks.wrapUpRequests` blocks
(`wrapup`) follow the capability block. `format`, `delivery-format`,
`capabilities` and `budget` are sent even for a stage that does not list them.
The engine fills only the placeholders a text actually contains; the reason
sentence of a wrap-up is filled once, into `tools-not-offered`. What a request
asks of the model about its materials and its history (how to read what is not
included, why the last request did not complete) is in these texts (M4 review),
so the prompt export, the neutral scan and the prompt-bearing check cover it.
The engine itself writes only record facts: headings, paths, sizes, ranges,
lines of the listing, tool results and that an input is not available.

Flow 1.5.0 (M287 part B, F2; stable prefix): the head of a request is the line
that names the stage and the `next-stage` line, then the stage task text; the
call line is no longer the third paragraph. Every request ends with
`request-status` ("## This request": the call, the supplementary rounds used,
the remaining budget and the writing reserve), after the listing of materials
not provided complete and the saved-read directory; in the stages that carry a
records summary, the summary generated for the request follows it (level two;
`records-summary-at-end` says so where level two is). `tools-offered` and
`budget` say that these figures are there, and the heading of the tool rounds
("## Tool rounds of this stage") carries no count. Consecutive requests of a
stage then share their bytes up to the first new tool round, unless what the
earlier part states changed (a material, a file the user changed, how the last
request of the stage ended). `inputs.json` records `requestLayout: 2`.

Flow 1.5.0 (M287 part B, F4): in the listing of materials not provided
complete, the files this task's tools retrieved or extracted into a directory
of `sources/`, listed by path at level three, listed once and named by no tool
request of the stage, go grouped by directory after the other lines
(`materials-sources-grouped`): a directory of several files has one line with
the label of each file retrieved into it and how many files of text were
extracted from which file, then one line per file with its full path, type and
size; a file alone in its directory keeps one line with its label, a search
address given as its decoded query, page and page size. The line each such file
has without the grouping is the note of its entry in `inputs.json`
(`materials-sources-read` or, without a reading tool, `materials-sources-no-read`;
they name it `calls/<callId>/inputs.json` with the call of the section This
request, never the literal call id).
The grouping is used only when the whole request is smaller in bytes and its
token estimate does not grow. Files a linked run inherited (`inherited/`), the
user's files, model-written files and program output keep their lines.

Flow 1.5.0 (M287 part B, F6): no common text was added for the lead of a
level-three stage body (`"provide": "lead"` in the material specs). The engine
labels the lead like a declared line range, and its line in the listing of
materials not provided complete gives the reason and where the rest is; how to
read it is the existing `materials-read-with-tool`. A request that offers no
tool reading task files (a wrap-up) gets the body complete, so no text is
needed there.

## Definition 0.8.0 (M13a part F)

In the original part F, only `format` changed among the common texts: a manuscript may be Markdown, or
REVTeX source with a BibTeX file, delivered as manuscript files (decision D28;
the sentence on the reading PDF that review P7 asked about is not written
back here, since the typesetting facts hold for the manuscript stages only and
are in stage 22's text). The check registry's `tool-path-outside-task`, whose
`promptText` the capability block quotes with every tool that takes a path,
names `final/` and `presentations/<stage>/manuscript/` beside `service/`
(the coordinator's ruling on M13a part D, N21). The records summary's section on
the references of the current manuscript is engine output (record facts, M13a
part C), not a common text; the stage texts of 23-25 say how to use it.

The later capacity checkpoint in the same unpublished 0.8.0 draft also changed
`tools-offered` and `materials-no-read-tool`. Those texts describe historical
saved outputs supplied as marked mechanical excerpts with their original
paths when no reading tool is offered, keep the latest round's outputs
complete, and distinguish supplied ranges from portions not supplied or read.
These wording changes add no fields or conditions for advancing. They describe
the draft source behavior; they do not claim it has been deployed to an instance.
