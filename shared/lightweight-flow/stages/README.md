# Stage task texts

One Markdown file per navigator stage, named `NN-<stageId>.md` (for example
`01-reference_intake.md`). `tools/lightweight/build-flow.mjs` compiles them into
`server/src/generated/lightweightFlow.generated.ts` and
`docs/lightweight/flow-prompts.txt`.

Definition 0.0.x carried no stage task text; the first texts arrived with
definition 0.1.0 (implementation plan M4). Each text ends with the sentence on
optional headings and separators. This README is not compiled.

A sentence that says what the application does is written only after the
engine does it and a test pins it ("engine first, sentences after"; M4 removed
a sentence on a local behaviour not yet built). Definition 0.8.0 (M13a part F)
finalised stages 22-25 this way: the registration rules of the manuscript
(stage body or manuscript files, the ordinary file separator not part of it,
the current manuscript and its label, a revision left out when it cannot be
completed), the typesetting of the manuscript PDF in stage 22, the conditional
material sentence of 23-25, the matching of the references in 24 and 25, and
the local part of the Final Report in 25. Those sentences are pinned word for
word in `server/tests/lightweight/helpers/manuscriptStageTexts.ts`, which
`flowDefinition.test.ts`, `promptBearingManuscript.test.ts` and
`v2/render.manuscript.v2.ts` (the typesetting sentence, built clause by clause
with the real XeLaTeX) read; changing one means changing the engine first and
that file with it.
