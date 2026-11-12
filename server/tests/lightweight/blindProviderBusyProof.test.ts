// Offline provider-capacity proof and locked registration regressions only.
// Synthetic records and owned temporary files; no Native, HTTP, account or research task.
await import(new URL("../../../tools/tests/lightweight/blind-provider-busy-retry.test.mjs", import.meta.url).href);
await import(new URL("../../../tools/tests/lightweight/blind-provider-busy-registration.test.mjs", import.meta.url).href);
export {};
