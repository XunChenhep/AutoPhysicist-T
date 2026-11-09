import path from "node:path";

const SAFE_SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const WINDOWS_RESERVED_BASENAME_PATTERN = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export class InvalidSessionIdError extends Error {
  constructor() {
    super("Invalid session id.");
    this.name = "InvalidSessionIdError";
  }
}

/**
 * Session ids are persisted as filesystem basenames. UUIDs satisfy this format,
 * while the conservative fallback keeps legacy alphanumeric ids readable.
 */
export function requireSafeSessionId(value: unknown): string {
  if (
    typeof value !== "string" ||
    !SAFE_SESSION_ID_PATTERN.test(value) ||
    WINDOWS_RESERVED_BASENAME_PATTERN.test(value)
  ) {
    throw new InvalidSessionIdError();
  }
  return value;
}

function isOutsideRoot(relativePath: string): boolean {
  return (
    relativePath === ".." ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  );
}

/** Resolve a session-owned direct child and prove it remains below the supplied root. */
export function resolveSessionStorageTarget(
  rootPath: string,
  sessionId: unknown,
  suffix: "" | ".json" | ".json.bak" = "",
): string {
  const safeSessionId = requireSafeSessionId(sessionId);
  const resolvedRoot = path.resolve(rootPath);
  const target = path.resolve(resolvedRoot, `${safeSessionId}${suffix}`);
  const relative = path.relative(resolvedRoot, target);
  if (!relative || isOutsideRoot(relative) || path.dirname(relative) !== ".") {
    throw new InvalidSessionIdError();
  }
  return target;
}
