import type { ModelCatalogEntry, ModelConfig } from "../types.js";

function joinUrl(baseUrl: string, suffix: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${suffix}`;
}

function normalizeLabel(id: string, label?: string): ModelCatalogEntry {
  const trimmedId = id.trim();
  const trimmedLabel = label?.trim();
  return {
    id: trimmedId,
    label:
      trimmedLabel && trimmedLabel !== trimmedId
        ? trimmedLabel.toLowerCase().includes(trimmedId.toLowerCase())
          ? trimmedLabel
          : `${trimmedLabel} (${trimmedId})`
        : trimmedId,
  };
}

function dedupeModels(entries: ModelCatalogEntry[]): ModelCatalogEntry[] {
  const unique = new Map<string, ModelCatalogEntry>();
  for (const entry of entries) {
    const id = entry.id.trim();
    if (!id || unique.has(id)) {
      continue;
    }
    unique.set(id, normalizeLabel(id, entry.label));
  }
  return [...unique.values()].sort((left, right) => left.label.localeCompare(right.label));
}

export async function fetchOpenAICompatibleModelCatalog(payload: {
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
}): Promise<ModelCatalogEntry[]> {
  const apiKey = payload.apiKey?.trim() || (payload.apiKeyEnv ? process.env[payload.apiKeyEnv] : undefined);
  if (!apiKey) {
    throw new Error("An API key or apiKeyEnv value is required before fetching API models.");
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };

  const response = await fetch(joinUrl(payload.baseUrl, "/models"), {
    method: "GET",
    headers,
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const data = (await response.json()) as {
    data?: Array<Record<string, unknown>>;
    models?: Array<Record<string, unknown>>;
  };

  const rawEntries = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
  const models = dedupeModels(
    rawEntries
      .map((entry) => {
        const id =
          typeof entry.id === "string"
            ? entry.id
            : typeof entry.name === "string"
              ? entry.name
              : typeof entry.model === "string"
                ? entry.model
                : "";

        if (!id.trim()) {
          return null;
        }

        const label =
          typeof entry.owned_by === "string"
            ? `${id} · ${entry.owned_by}`
            : typeof entry.object === "string"
              ? `${id} · ${entry.object}`
              : id;

        return normalizeLabel(id, label);
      })
      .filter((entry): entry is ModelCatalogEntry => Boolean(entry)),
  );

  if (!models.length) {
    throw new Error("No models were returned by this API endpoint.");
  }

  return models;
}

export async function scanOllamaModelCatalog(baseUrl: string): Promise<ModelCatalogEntry[]> {
  const response = await fetch(joinUrl(baseUrl, "/api/tags"), {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(await response.text());
  }

  const data = (await response.json()) as {
    models?: Array<Record<string, unknown>>;
  };

  const models = dedupeModels(
    (data.models ?? [])
      .map((entry) => {
        const id =
          typeof entry.name === "string"
            ? entry.name
            : typeof entry.model === "string"
              ? entry.model
              : typeof entry.id === "string"
                ? entry.id
                : "";

        if (!id.trim()) {
          return null;
        }

        const sizeLabel =
          typeof entry.size === "number" && Number.isFinite(entry.size)
            ? `${(entry.size / (1024 ** 3)).toFixed(1)} GB`
            : undefined;

        return normalizeLabel(id, sizeLabel ? `${id} · ${sizeLabel}` : id);
      })
      .filter((entry): entry is ModelCatalogEntry => Boolean(entry)),
  );

  if (!models.length) {
    throw new Error("No local models were found from the configured runtime.");
  }

  return models;
}
