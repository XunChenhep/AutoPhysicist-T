// Include the neutral runtime process-snapshot contract in full lightweight QA.
// No Native, provider, task, real PowerShell or scientific/session output is used.
await import(new URL('../../../tools/tests/codex-process-snapshot-properties.test.mjs', import.meta.url).href);
