import assert from "node:assert/strict";
import test from "node:test";
import {
  CURRENT_RESEARCH_SESSION_SCHEMA_VERSION,
  migrateResearchSessionRecord,
} from "../src/services/sessionMigrations.js";

test("unversioned research sessions migrate monotonically to the current schema", () => {
  const result = migrateResearchSessionRecord({ id: "legacy-session", workflow: {} });
  assert.equal(result.migrated, true);
  assert.equal(result.sourceSchemaVersion, "legacy-unversioned");
  assert.equal(result.session.schemaVersion, CURRENT_RESEARCH_SESSION_SCHEMA_VERSION);
  assert.equal(result.session.id, "legacy-session");
});

test("current research sessions remain unchanged by the migration boundary", () => {
  const result = migrateResearchSessionRecord({
    schemaVersion: CURRENT_RESEARCH_SESSION_SCHEMA_VERSION,
    id: "current-session",
    workflow: {},
  });
  assert.equal(result.migrated, false);
  assert.equal(result.session.schemaVersion, CURRENT_RESEARCH_SESSION_SCHEMA_VERSION);
});

test("unknown future research session schemas fail closed without reinterpretation", () => {
  assert.throws(
    () => migrateResearchSessionRecord({ schemaVersion: "autophysicist-research-session-v99" }),
    /Unsupported research session schema/,
  );
});
