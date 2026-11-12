// Pure model-selection contracts. Historical argv never grants a future launch.
import { ensure } from './common.mjs';
export const CODEX_MODEL_SELECTION_POLICY = 'codex-explicit-model-selection-v1';
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
export function validateCodexModelSelection(value, expectedModel = null) {
  ensure(value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype,null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === 2 && Object.keys(value).sort().join(',') === 'model,policy'
    && Object.values(Object.getOwnPropertyDescriptors(value)).every(d => Object.hasOwn(d, 'value') && d.enumerable)
    && value.policy === CODEX_MODEL_SELECTION_POLICY && identifier(value.model)
    && (expectedModel === null || value.model === expectedModel),
  'CODEX_MODEL_SELECTION_INVALID', 'The exact versioned model selection must match the pinned author model.');
  return { policy: CODEX_MODEL_SELECTION_POLICY, model: value.model };
}
export function codexLiveModelSelection(authorModel, pin) {
  ensure(identifier(authorModel) && identifier(pin?.model) && authorModel === pin.model,
    'CODEX_MODEL_SELECTION_REQUIRED', 'A live launch requires an explicit author model equal to its context pin.');
  return validateCodexModelSelection({ policy: CODEX_MODEL_SELECTION_POLICY, model: authorModel }, pin.model);
}
export function codexReplayModelSelection(launch, { expectedModel = null, historicalReplay = false } = {}) {
  ensure(typeof historicalReplay === 'boolean', 'CODEX_MODEL_SELECTION_INVALID', 'Historical replay must be explicit.');
  if (!Object.hasOwn(launch, 'modelSelection')) {
    ensure(historicalReplay === true, 'CODEX_MODEL_SELECTION_REQUIRED', 'A new attempt cannot use historical default-model argv.');
    return null;
  }
  return validateCodexModelSelection(launch.modelSelection, expectedModel);
}
export function validateCodexModelSelectionPolicy(value, { allowHistorical = false } = {}) {
  ensure(value === CODEX_MODEL_SELECTION_POLICY || allowHistorical && value === undefined,
    'CODEX_MODEL_SELECTION_INVALID', 'Unknown or missing model-selection policy.');
  return value;
}
