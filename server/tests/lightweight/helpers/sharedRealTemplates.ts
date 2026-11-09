// Explicit per-run runner opt-in only. Old direct-test builders remain the default.
import { fileURLToPath } from "node:url";

export type RealTemplateName = "at-manuscript-review" | "after-manuscript-review" | "after-final-report" | "service-base";
const repository = fileURLToPath(new URL("../../../../", import.meta.url));
const runtime = import(new URL("../../../../tools/lightweight/quick-layer-real-templates.mjs", import.meta.url).href);

export async function sharedRealTemplate(name: RealTemplateName, privateParent: string): Promise<{ root: string; taskId: string } | null> {
  const { AP_LW_REAL_TEMPLATE_POOL: pool, AP_LW_REAL_TEMPLATE_TOKEN: token, AP_LW_REAL_TEMPLATE_MANIFEST_SHA256: manifestSha256 } = process.env;
  if (pool === undefined && token === undefined && manifestSha256 === undefined) return null;
  if (!pool || !token || !manifestSha256) throw new Error("incomplete per-run real template binding (no inline fallback)");
  return (await runtime).copyRealTemplate(pool, name, privateParent, token, manifestSha256, repository) as Promise<{ root: string; taskId: string }>;
}
