export interface LocalRuntimeProfile {
  readonly profileId: "autophysicist-v4";
  readonly frontendPort: number;
  readonly backendPort: number;
  readonly relayPort: number;
  readonly browserStorageNamespace: "autophysicist:v4";
}
export function validateLocalRuntimeProfile(value: unknown): Readonly<LocalRuntimeProfile>;
export const LOCAL_RUNTIME: Readonly<LocalRuntimeProfile>;
export const FRONTEND_ORIGIN: string;
export const BACKEND_ORIGIN: string;
export const RELAY_ORIGIN: string;
export const BROWSER_STORAGE_KEYS: Readonly<{
  selectedModel: string;
  activeRequest: string;
  authorDraftPrefix: string;
}>;
export function isAllowedLocalBrowserOrigin(origin: string | undefined): boolean;
