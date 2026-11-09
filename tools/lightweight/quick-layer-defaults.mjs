// Runner policy only. The existing pool library keeps its explicit opt-in API.
// Quick builds four current-run real fixtures once, then gives each test ordinary
// private copies. Inline diagnosis disables only the pool, not private TEMP.
import { temporaryParentOption } from "./quick-layer-runtime.mjs";
import { realTemplatesOption } from "./quick-layer-real-templates.mjs";

// The runner supplies the read-only checked OS default; explicit options retain
// their existing validation and do not silently fall back when invalid.
export function quickLayerOptions(argumentsGiven, layerName, environment = process.env, defaultParent = null) {
  if (layerName !== "quick" && layerName !== "blind") throw new TypeError("Unknown test layer.");
  const temporaryParent = temporaryParentOption(argumentsGiven, environment)
    ?? temporaryParentOption([], { AP_LW_TEST_TEMP_PARENT: defaultParent });
  const disabled = argumentsGiven.filter(argument => argument === "--no-shared-real-templates" || argument.startsWith("--no-shared-real-templates="));
  const enabled = argumentsGiven.filter(argument => argument === "--shared-real-templates" || argument.startsWith("--shared-real-templates="));
  if (disabled.length) {
    if (disabled.length !== 1 || disabled[0] !== "--no-shared-real-templates" || layerName !== "quick"
      || enabled.length || environment.AP_LW_TEST_SHARED_REAL_TEMPLATES !== undefined)
      throw new Error("--no-shared-real-templates is a single quick-only diagnostic option; it cannot conflict with a pool opt-in");
    return Object.freeze({ temporaryParent, sharedRealTemplates: false });
  }
  if (layerName === "blind")
    return Object.freeze({ temporaryParent, sharedRealTemplates: realTemplatesOption(argumentsGiven, layerName, temporaryParent, environment) });
  const effectiveArguments = enabled.length || environment.AP_LW_TEST_SHARED_REAL_TEMPLATES !== undefined
    ? argumentsGiven : [...argumentsGiven, "--shared-real-templates"];
  return Object.freeze({ temporaryParent,
    sharedRealTemplates: realTemplatesOption(effectiveArguments, layerName, temporaryParent, environment) });
}

// Windows child environments are case-insensitive even when an intermediate
// copied JS object is not. Purge every spelling of only these reserved bindings.
export function freshPoolChildEnvironment(environment) {
  const child = { ...environment };
  const reserved = new Set(["AP_LW_REAL_TEMPLATE_POOL", "AP_LW_REAL_TEMPLATE_TOKEN", "AP_LW_REAL_TEMPLATE_MANIFEST_SHA256", "AP_LW_TEST_SHARED_REAL_TEMPLATES"]);
  for (const key of Object.keys(child)) if (reserved.has(key.toUpperCase())) delete child[key];
  return child;
}
