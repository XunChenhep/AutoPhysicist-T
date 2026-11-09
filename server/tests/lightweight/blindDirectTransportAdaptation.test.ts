// Offline adapter regressions only. No Native launch, HTTP, task mutation or
// private transcript is required by this normally discovered blind test file.
await import(new URL("../../../tools/tests/codex-direct-input.test.mjs", import.meta.url).href);
await import(new URL("../../../tools/tests/codex-direct-author.test.mjs", import.meta.url).href);
await import(new URL("../../../tools/tests/codex-direct-channel.test.mjs", import.meta.url).href);
await import(new URL("../../../tools/tests/codex-stdout-reconnect.test.mjs", import.meta.url).href);
await import(new URL("../../../tools/tests/codex-instruction-source-replay.test.mjs", import.meta.url).href);
await import(new URL("../../../tools/tests/codex-model-selection-diagnostic.test.mjs", import.meta.url).href);
export {};
