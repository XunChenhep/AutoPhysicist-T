import test from "node:test";
import assert from "node:assert/strict";
import { isContextCapacityFailure } from "../src/v4/contextCapacityFailure.js";
import type { V4AutomaticWireResponse } from "../src/v4/automaticTransport.js";
const wire = (status: number, error: unknown): V4AutomaticWireResponse => ({ httpStatus: status, complete: true, failure: null, responseText: JSON.stringify({ error }), providerRequestId: null });
test("known complete capacity rejection is distinct from network, auth and scientific content", () => {
  assert(isContextCapacityFailure(wire(400, { code: "context_length_exceeded" })));
  assert(isContextCapacityFailure(wire(400, { message: "This model's maximum context length was exceeded." })));
  assert(isContextCapacityFailure(wire(413, null)));
  for (const status of [200, 401, 403, 429, 500]) assert(!isContextCapacityFailure(wire(status, { code: "context_length_exceeded" })));
  assert(!isContextCapacityFailure(wire(400, { code: "invalid_api_key" })));
  assert(!isContextCapacityFailure({ ...wire(400, { code: "context_length_exceeded" }), complete: false }));
  assert(!isContextCapacityFailure({ ...wire(400, { code: "context_length_exceeded" }), failure: "network_error" }));
});
