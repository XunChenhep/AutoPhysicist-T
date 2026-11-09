## Separator lines (optional)

Each separator stands on its own line outside code fences; case and spacing inside it do not matter. Text before the first separator, and text between the end of a file and the next separator, is the stage body.

- `{{researchNote}}`: the new version of the research note follows, up to the next separator line.
- `{{issuesAndRevisions}}`: issues and revisions follow. It may appear more than once; every part is kept and appended to the revision record.
- `{{fileStart}}` ... `{{fileEnd}}`: a file of this stage, saved exactly as written under the given relative name.
- `{{manuscriptFile}}` ... `{{fileEnd}}`: in Manuscript Draft, Manuscript Review and Journal-Fit Review, a file of the manuscript (for example the REVTeX source or the BibTeX file); in other stages it is saved as an ordinary file.

{{fileNamePrompt}}
{{splicePrompt}}
{{lineEndingPrompt}}
