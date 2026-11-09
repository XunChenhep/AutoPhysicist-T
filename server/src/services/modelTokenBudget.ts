import type { ModelConfig } from "../types.js";
import { MODEL_CAPACITY_POLICY } from "../../../shared/model-capacity.mjs";

export const DEFAULT_MODEL_CONTEXT_WINDOW_TOKENS = MODEL_CAPACITY_POLICY.contextTokens;
export const DEFAULT_MODEL_MAX_OUTPUT_TOKENS = MODEL_CAPACITY_POLICY.maxOutputTokens;
export const MIN_WORKFLOW_INPUT_TOKENS = 8_000;
export const MODEL_SAFETY_RESERVE_TOKEN_CEILING = MODEL_CAPACITY_POLICY.safetyTokens;

// Compatibility aliases use the same fixed policy as manual v4 sessions and adapters.
// Old per-model declarations cannot silently lower or raise the application's envelope.
export const REGISTRY_STANDARD_MODEL_NAME = "deepseek-v4-pro";
export const REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS = MODEL_CAPACITY_POLICY.contextTokens;
export const REGISTRY_STANDARD_MAX_OUTPUT_TOKENS = MODEL_CAPACITY_POLICY.maxOutputTokens;

/** A positive finite integer is a declaration; anything else reads as "not declared". */
export function readDeclaredTokenCapability(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

/**
 * Apply the fixed application envelope to every registry model, including old records
 * with explicit declarations. This does not assert that a provider supports the policy.
 */
export function applyRegistryStandardTokenCapabilities<T extends { contextWindowTokens?: number; maxOutputTokens?: number }>(
  model: T,
): T & { contextWindowTokens: number; maxOutputTokens: number } {
  return {
    ...model,
    contextWindowTokens: REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS,
    maxOutputTokens: REGISTRY_STANDARD_MAX_OUTPUT_TOKENS,
  };
}

export class ModelTokenCapabilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelTokenCapabilityError";
  }
}

export function resolveModelTokenCapabilities(_model: ModelConfig): {
  contextWindowTokens: number;
  maxOutputTokens: number;
} {
  void _model; // Compatibility argument; per-model overrides are intentionally ignored.
  return {
    contextWindowTokens: DEFAULT_MODEL_CONTEXT_WINDOW_TOKENS,
    maxOutputTokens: DEFAULT_MODEL_MAX_OUTPUT_TOKENS,
  };
}

export function resolveDefaultContextWindowTokens(model: ModelConfig): number {
  return resolveModelTokenCapabilities(model).contextWindowTokens;
}

export function resolveDefaultMaxOutputTokens(model: ModelConfig): number {
  return resolveModelTokenCapabilities(model).maxOutputTokens;
}

export function resolveSafetyReserveTokens(_model: ModelConfig, _contextWindowTokens: number): number {
  void _model;
  void _contextWindowTokens;
  return MODEL_CAPACITY_POLICY.safetyTokens;
}

// A length retry may reuse the fixed ceiling but must never silently exceed it.
export function resolveOutputRetryCeilingTokens(model: ModelConfig): number {
  return resolveModelTokenCapabilities(model).maxOutputTokens;
}
