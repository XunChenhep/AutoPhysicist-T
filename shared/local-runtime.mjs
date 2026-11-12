import profile from "./local-runtime.json" with { type: "json" };

// Runtime preparation only: this profile does not change scientific workflow rules.
export function validateLocalRuntimeProfile(value) {
  if (!value || typeof value !== "object" || value.profileId !== "autophysicist-v4"
      || value.browserStorageNamespace !== "autophysicist:v4") {
    throw new Error("Invalid v4 local runtime profile or browser storage namespace.");
  }
  const ports = [value.frontendPort, value.backendPort, value.relayPort];
  if (ports.some((port) => !Number.isInteger(port) || port < 1 || port > 65535)
      || new Set(ports).size !== ports.length) {
    throw new Error("Local runtime ports must be distinct integers between 1 and 65535.");
  }
  return Object.freeze({ ...value });
}

export const LOCAL_RUNTIME = validateLocalRuntimeProfile(profile);
export const FRONTEND_ORIGIN = `http://127.0.0.1:${LOCAL_RUNTIME.frontendPort}`;
export const BACKEND_ORIGIN = `http://127.0.0.1:${LOCAL_RUNTIME.backendPort}`;
export const RELAY_ORIGIN = `http://127.0.0.1:${LOCAL_RUNTIME.relayPort}`;
export const BROWSER_STORAGE_KEYS = Object.freeze({
  selectedModel: `${LOCAL_RUNTIME.browserStorageNamespace}:selected-model-id`,
  activeRequest: `${LOCAL_RUNTIME.browserStorageNamespace}:active-request`,
  authorDraftPrefix: `${LOCAL_RUNTIME.browserStorageNamespace}:author-draft:`,
});

const allowedBrowserOrigins = new Set([
  FRONTEND_ORIGIN,
  `http://localhost:${LOCAL_RUNTIME.frontendPort}`,
  `http://[::1]:${LOCAL_RUNTIME.frontendPort}`,
]);

export function isAllowedLocalBrowserOrigin(origin) {
  if (!origin) return true; // Non-browser local clients retain the existing policy.
  try {
    return allowedBrowserOrigins.has(new URL(origin).origin.toLowerCase());
  } catch {
    return false;
  }
}
