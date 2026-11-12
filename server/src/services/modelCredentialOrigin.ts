/** Explicit URL origins include scheme, normalized hostname, and effective port. */
export function modelCredentialOriginsMatch(previousBaseUrl: string, nextBaseUrl: string): boolean {
  try {
    const previous = new URL(previousBaseUrl);
    const next = new URL(nextBaseUrl);
    return ["http:", "https:"].includes(previous.protocol) &&
      ["http:", "https:"].includes(next.protocol) &&
      !previous.username && !previous.password && !next.username && !next.password &&
      previous.origin === next.origin;
  } catch {
    return false;
  }
}

export function isModelCredentialPlaceholder(value: string | undefined): boolean {
  const normalized = value?.trim() ?? "";
  return /^(?:[●•*]{3,}|\[?(?:redacted|stored|hidden)\]?|(?:sk-)?\*{3,})$/i.test(normalized);
}

export function requireStoredModelCredentialOrigin(previousBaseUrl: string, nextBaseUrl: string): void {
  if (!modelCredentialOriginsMatch(previousBaseUrl, nextBaseUrl)) {
    throw new Error("The API endpoint origin changed. Enter a new API key for this endpoint or clear the stored key before saving; the previous provider's credential cannot be reused automatically.");
  }
}

export function resolveModelCatalogCredentials(input: {
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
  allowStoredApiKey: boolean;
  existingModel?: { baseUrl: string; apiKey?: string; apiKeyEnv?: string };
}): { apiKey?: string; apiKeyEnv?: string } {
  const apiKey = isModelCredentialPlaceholder(input.apiKey) ? undefined : input.apiKey?.trim() || undefined;
  const apiKeyEnv = input.apiKeyEnv?.trim() || undefined;
  if (apiKey) return { apiKey };
  const existing = input.existingModel;
  if (apiKeyEnv && apiKeyEnv !== existing?.apiKeyEnv) return { apiKeyEnv };
  if (existing && (apiKeyEnv || (input.allowStoredApiKey && (existing.apiKey || existing.apiKeyEnv)))) {
    requireStoredModelCredentialOrigin(existing.baseUrl, input.baseUrl);
  }
  if (apiKeyEnv) return { apiKeyEnv };
  return input.allowStoredApiKey && existing
    ? { apiKey: existing.apiKey, apiKeyEnv: existing.apiKeyEnv }
    : {};
}
