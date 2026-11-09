import type { AppSettings, AuthorProfile } from "../types.js";

/** Owner-selected example data for a newly created task, never a claim about a
 * real institution, mailbox, grant or ORCID. Existing task snapshots are inputs. */
export const BUILTIN_AUTHOR_EXAMPLE: Readonly<AuthorProfile> = Object.freeze({
  id: "autophysicist-builtin-author-example", name: "Autophysicist", affiliation: "XXX", address: "",
  email: "XXX@XXXX", orcid: "", fund: "Prepared with the assistance of the AutoPhysicist research workflow.",
});

/** The exemption is limited to the complete built-in example, not an arbitrary
 * profile that happens to contain Xs or retain its technical id after editing. */
export function isBuiltinAuthorExample(author: AuthorProfile): boolean {
  return (Object.keys(BUILTIN_AUTHOR_EXAMPLE) as Array<keyof AuthorProfile>)
    .every(field => author[field] === BUILTIN_AUTHOR_EXAMPLE[field]);
}

/** Lightweight-only preference callbacks. null means never configured; an
 * explicitly saved empty list is data and must remain empty after a restart.
 * The historical settings normalizer may supply a blank row without a save. */
export function createLightweightAuthorDefaults(storage: {
  loadSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;
}) {
  return {
    read: async (): Promise<AuthorProfile[] | null> => {
      const settings = await storage.loadSettings(), authors = settings.defaultAuthors ?? [];
      const configured = settings.lightweightAuthorDefaultsSaved === true || authors.some(author =>
        [author.name, author.affiliation, author.address, author.email, author.orcid, author.fund]
          .some(value => typeof value === "string" && value.trim().length > 0));
      return configured ? structuredClone(authors) : null;
    },
    save: async (authors: AuthorProfile[]): Promise<void> => {
      const snapshot = structuredClone(authors), settings = await storage.loadSettings();
      await storage.saveSettings({ ...settings, defaultAuthors: snapshot, lightweightAuthorDefaultsSaved: true });
    },
  };
}
