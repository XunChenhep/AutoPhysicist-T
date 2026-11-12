import { FRONTEND_RELEASE_CONTRACT } from "../shared/release-contract.generated.mjs";

export const RELEASE_REQUEST_HEADER = "X-AutoPhysicist-Release";
/** Bind all browser writes to the compiled frontend identity; never mutate caller headers. */
export function withReleaseIdentity(init: RequestInit = {}): RequestInit {
  if (["GET", "HEAD", "OPTIONS"].includes((init.method ?? "GET").toUpperCase())) return init;
  const headers = new Headers(init.headers);
  headers.set(RELEASE_REQUEST_HEADER, FRONTEND_RELEASE_CONTRACT.fingerprint);
  return { ...init, headers };
}
