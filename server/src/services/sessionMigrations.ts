import type { ResearchSession } from "../types.js";

export const CURRENT_RESEARCH_SESSION_SCHEMA_VERSION = "autophysicist-research-session-v1" as const;
export const LEGACY_UNVERSIONED_SESSION_SCHEMA = "legacy-unversioned" as const;

export interface ResearchSessionMigrationResult {
  session: ResearchSession;
  migrated: boolean;
  sourceSchemaVersion: string;
  targetSchemaVersion: typeof CURRENT_RESEARCH_SESSION_SCHEMA_VERSION;
}

export function migrateResearchSessionRecord(value: unknown): ResearchSessionMigrationResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Stored research session is not a JSON object.");
  }

  const record = value as Record<string, unknown>;
  const sourceSchemaVersion =
    typeof record.schemaVersion === "string" && record.schemaVersion.trim()
      ? record.schemaVersion.trim()
      : LEGACY_UNVERSIONED_SESSION_SCHEMA;

  if (
    sourceSchemaVersion !== LEGACY_UNVERSIONED_SESSION_SCHEMA &&
    sourceSchemaVersion !== CURRENT_RESEARCH_SESSION_SCHEMA_VERSION
  ) {
    throw new Error(
      `Unsupported research session schema ${sourceSchemaVersion}. ` +
        `This build supports ${CURRENT_RESEARCH_SESSION_SCHEMA_VERSION}; the stored file was not rewritten.`,
    );
  }

  const migrated = sourceSchemaVersion !== CURRENT_RESEARCH_SESSION_SCHEMA_VERSION;
  return {
    session: {
      ...record,
      schemaVersion: CURRENT_RESEARCH_SESSION_SCHEMA_VERSION,
    } as unknown as ResearchSession,
    migrated,
    sourceSchemaVersion,
    targetSchemaVersion: CURRENT_RESEARCH_SESSION_SCHEMA_VERSION,
  };
}
