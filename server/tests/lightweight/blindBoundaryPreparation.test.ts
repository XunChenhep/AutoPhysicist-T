// Offline metadata/fence fixtures only; no Native, API, service or research task.
import "../offline-audit/deny-network.mjs";
await import(new URL("../../../tools/tests/lightweight/blind-boundary-preparation.test.mjs", import.meta.url).href);
export {};
