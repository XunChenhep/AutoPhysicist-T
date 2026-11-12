// The page's text for a refusal of the legacy read-only guard (M5; mounted only with the flag on): the English
// hint of this build, never the guard's `error` text and never its JSON (interface adaptation section 3: the
// interface text is English; M14b now supplies the registered linked-run entry).
// The 409 answer itself is unchanged (plan M5 item 6(a), check registry legacy-task-read-only): its `error`,
// `code`, `message` and rejection record stay in the answer and the backend records. No imports: the legacy lab
// client (src/v4ControlLabClient.ts) uses it too.

export const LEGACY_READ_ONLY_HINT = "Legacy v4 tasks are read-only in the lightweight flow. Viewing, exports and request packages work as before; "
  + "To continue research, use Linked Run to create a new lightweight task from a saved stage boundary; the historical task stays unchanged.";
/** The same for a legacy draft (a project without a session), which is only listed while the flow is on (M5 guard). */
export const LEGACY_DRAFT_READ_ONLY_HINT = "Legacy v4 drafts (projects without a session) are only listed in the lightweight flow: they cannot be edited, "
  + "renamed, archived or started. Create a lightweight task instead.";

/** The legacy draft routes of the M5 guard (draft creation, draft edit): their refusal names what a draft allows. */
export function legacyDraftRoute(url: string, method = "GET"): boolean {
  const verb = method.toUpperCase();
  const pathname = url.split(/[?#]/)[0];
  return (verb === "POST" && pathname === "/api/v4/workspace/projects") || (verb === "PATCH" && /^\/api\/v4\/workspace\/projects\/[^/]+$/.test(pathname));
}

/** The hint for a parsed answer of the guard (409, code legacy_task_read_only); null for any other answer, which is shown as before. */
export function legacyReadOnlyRefusalHint(status: number, answer: unknown, draftRoute: boolean): string | null {
  if (status !== 409 || !answer || typeof answer !== "object" || (answer as { code?: unknown }).code !== "legacy_task_read_only") return null;
  return draftRoute ? LEGACY_DRAFT_READ_ONLY_HINT : LEGACY_READ_ONLY_HINT;
}
