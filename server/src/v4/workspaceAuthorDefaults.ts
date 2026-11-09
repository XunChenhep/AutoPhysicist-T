import type { AppSettings, AuthorProfile } from "../types.js";

/** A reusable user preference, not an authority for existing research projects. */
export interface V4WorkspaceAuthorDefaults {
  read(): Promise<AuthorProfile[]>;
  save(authors: AuthorProfile[]): Promise<void>;
}

/** Reuse the original saved preference so it survives reloads and restarts.
 * Historical per-project authors are not guessed from title/activity timestamps.
 * The legacy settings normalizer represents an empty list as one blank row. */
export function createSettingsAuthorDefaults(storage: {
  loadSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;
}): V4WorkspaceAuthorDefaults {
  return {
    read: async () => {
      const authors = (await storage.loadSettings()).defaultAuthors ?? [];
      return authors.some(author => [author.name, author.affiliation, author.address, author.email, author.orcid, author.fund]
        .some(value => value.trim().length > 0)) ? structuredClone(authors) : [];
    },
    save: async authors => {
      const snapshot = structuredClone(authors);
      try {
        const settings = await storage.loadSettings();
        await storage.saveSettings({ ...settings, defaultAuthors: snapshot });
      } catch (cause) {
        throw new Error("Author information was saved for this project, but could not be remembered for new projects. Check local settings access, then click Save Authors again. No research or API request was started.", { cause });
      }
    },
  };
}
