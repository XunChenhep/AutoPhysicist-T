import assert from "node:assert/strict";
import test from "node:test";
import { lightweightConsumptionText } from "../../../../src/lightweight/display.js";
import { lightweightInheritedStatusLine } from "../../../../src/lightweight/projection.js";

test("historical token accounting is unknown, never zero and never a null formatting failure", () => {
  const text = lightweightConsumptionText({ requestsSent: 7, callRecords: 9, inputTokens: null, outputTokens: null, callsWithoutUsage: 7, historicalUsageUnknown: true });
  assert.match(text, /^7 requests sent, input and output tokens unknown/);
  assert.doesNotMatch(text, /0 input|0 output|tokens reported/);
});

test("lightweight provider-reported counts keep their original display", () => {
  assert.equal(lightweightConsumptionText({ requestsSent: 2, callRecords: 2, inputTokens: 6, outputTokens: 10, callsWithoutUsage: 0 }), "2 requests sent, 6 input and 10 output tokens reported");
});

test("unknown historical request counts stay unknown while recorded zero stays zero", () => {
  const text = lightweightConsumptionText({ requestsSent: null, callRecords: 0, inputTokens: null, outputTokens: null, callsWithoutUsage: null,
    historicalUsageUnknown: true, unknown: { requests: ["No reliable stored request count"], cost: [], time: [] } });
  assert.match(text, /^requests sent unknown/); assert.match(text, /No reliable stored request count/);
  assert.match(text, /count of calls without usage unknown/); assert.doesNotMatch(text, /0 requests|0 calls/);
  assert.match(lightweightConsumptionText({ requestsSent: 0, callRecords: 0, inputTokens: null, outputTokens: null, callsWithoutUsage: 0 }), /^0 requests sent/);
});

test("failed historical records are not displayed as delivered in this or the earlier flow", () => {
  const text = lightweightInheritedStatusLine({ deliveredInTask: "v4-historical", deliveredAt: null, definitionVersion: "legacy", incomplete: true,
    status: "historical judgement, to be re-checked", localNotes: [{ kind: "historical_status", text: "Historical judgement, to be re-checked (failed)." }] });
  assert.match(text, /stored historical record/);
  assert.match(text, /failed/);
  assert.doesNotMatch(text, /delivered there/);
});
