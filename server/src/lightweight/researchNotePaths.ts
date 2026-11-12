// The paths of the current research note and its version files (charter 5; file-handoff.md section 15). researchRecords.ts
// defines the research records and re-exports these. M13a part A: they live in a module of their own so that edits.ts, which
// researchRecords.ts now imports for the edit facts of the current manuscript (currentManuscriptOf), can name them without an
// import cycle. Constants only.
export const RESEARCH_NOTE_PATH = "run/current-research.md";
export const VERSIONS_DIRECTORY = "run/versions";
export const INITIAL_RESEARCH_NOTE_VERSION = `${VERSIONS_DIRECTORY}/research-note-00-initial.md`;
