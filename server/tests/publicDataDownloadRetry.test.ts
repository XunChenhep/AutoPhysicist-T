import assert from "node:assert/strict";
import test from "node:test";
import {
  PublicDataDownloadError,
  fetchPublicDataBytesWithRetry,
  isRetryablePublicDataHttpStatus,
  parsePublicDataRetryAfterMs,
  type PublicDataDownloadFetch,
} from "../src/services/publicDataDownloadRetry.js";

function response(
  body: BodyInit | null,
  status = 200,
  headers?: HeadersInit,
): Response {
  return new Response(body, { status, headers });
}

test("public-data retry uses deterministic 1s/2s waits and stops after three attempts", async () => {
  let nowMs = 0;
  let calls = 0;
  const sleeps: number[] = [];
  const statuses = [500, 503, 200];

  const result = await fetchPublicDataBytesWithRetry({
    url: "https://data.example/file.csv",
    now: () => nowMs,
    totalBudgetMs: 10_000,
    fetchImpl: async () => {
      const status = statuses[calls] ?? 500;
      calls += 1;
      return response(status === 200 ? "value\n1\n" : "temporary", status, {
        "content-type": "text/csv",
      });
    },
    sleepImpl: async (delayMs) => {
      sleeps.push(delayMs);
      nowMs += delayMs;
    },
  });

  assert.equal(result.bytes.toString("utf8"), "value\n1\n");
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [1_000, 2_000]);
  assert.deepEqual(result.diagnostics.retryDelaysMs, [1_000, 2_000]);
  assert.deepEqual(
    result.diagnostics.attempts.map((attempt) => attempt.retryReason),
    ["http_5xx", "http_5xx", undefined],
  );
});

test("public-data retry honours a bounded Retry-After value", async () => {
  let nowMs = Date.parse("2026-08-31T12:00:00.000Z");
  let calls = 0;
  const sleeps: number[] = [];

  const result = await fetchPublicDataBytesWithRetry({
    url: "https://data.example/rate-limited.json",
    now: () => nowMs,
    totalBudgetMs: 10_000,
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? response("slow down", 429, { "retry-after": "3" })
        : response("{}", 200, { "content-type": "application/json" });
    },
    sleepImpl: async (delayMs) => {
      sleeps.push(delayMs);
      nowMs += delayMs;
    },
  });

  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [3_000]);
  assert.equal(result.diagnostics.attempts[0]?.retryDelaySource, "retry_after");
});

test("public-data retry does not ignore an excessive Retry-After instruction", async () => {
  let calls = 0;
  const sleeps: number[] = [];

  await assert.rejects(
    fetchPublicDataBytesWithRetry({
      url: "https://data.example/rate-limited.json",
      totalBudgetMs: 60_000,
      retryAfterMaxWaitMs: 30_000,
      fetchImpl: async () => {
        calls += 1;
        return response("slow down", 429, { "retry-after": "120" });
      },
      sleepImpl: async (delayMs) => {
        sleeps.push(delayMs);
      },
    }),
    (error: unknown) =>
      error instanceof PublicDataDownloadError &&
      error.code === "retry_after_exceeds_wait_cap",
  );

  assert.equal(calls, 1);
  assert.deepEqual(sleeps, []);
});

test("public-data retry treats 404 and HTTP 408 as terminal statuses", async (context) => {
  for (const status of [404, 408]) {
    await context.test(String(status), async () => {
      let calls = 0;
      await assert.rejects(
        fetchPublicDataBytesWithRetry({
          url: `https://data.example/status-${status}`,
          fetchImpl: async () => {
            calls += 1;
            return response("terminal", status);
          },
          sleepImpl: async () => {
            assert.fail("terminal HTTP responses must not schedule a retry");
          },
        }),
        (error: unknown) =>
          error instanceof PublicDataDownloadError &&
          error.code === "non_retryable_http" &&
          error.status === status,
      );
      assert.equal(calls, 1);
    });
  }
});

test("public-data retry recovers from network and body-read failures", async () => {
  let calls = 0;
  const brokenBody = response("partial", 200);
  Object.defineProperty(brokenBody, "arrayBuffer", {
    value: async () => {
      throw new Error("socket closed while reading the body");
    },
  });

  const result = await fetchPublicDataBytesWithRetry({
    url: "https://data.example/transient.bin",
    totalBudgetMs: 10_000,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("network connection reset");
      if (calls === 2) return brokenBody;
      return response("complete", 200, { "content-type": "application/octet-stream" });
    },
    sleepImpl: async () => {},
  });

  assert.equal(result.bytes.toString("utf8"), "complete");
  assert.deepEqual(
    result.diagnostics.attempts.map((attempt) => attempt.retryReason),
    ["network", "body_read", undefined],
  );
});

test("public-data retry classifies a request timeout as transient", async () => {
  let calls = 0;
  const fetchImpl: PublicDataDownloadFetch = async () => {
    calls += 1;
    if (calls > 1) return response("after-timeout");
    const timeout = new Error("upstream headers timed out");
    timeout.name = "TimeoutError";
    throw timeout;
  };

  const result = await fetchPublicDataBytesWithRetry({
    url: "https://data.example/slow.bin",
    totalBudgetMs: 1_000,
    retryDelaysMs: [0, 0],
    fetchImpl,
    sleepImpl: async () => {},
  });

  assert.equal(calls, 2);
  assert.equal(result.diagnostics.attempts[0]?.retryReason, "timeout");
  assert.equal(result.bytes.toString("utf8"), "after-timeout");
});

test("public-data retry follows redirects inside the same attempt and shared redirect budget", async () => {
  let nowMs = 0;
  const requestedUrls: string[] = [];
  const validatedUrls: string[] = [];
  let finalCalls = 0;

  const result = await fetchPublicDataBytesWithRetry({
    url: "https://data.example/start",
    now: () => nowMs,
    totalBudgetMs: 10_000,
    maxRedirects: 2,
    validateUrl: async (url) => {
      validatedUrls.push(url);
      return new URL(url);
    },
    fetchImpl: async (url) => {
      requestedUrls.push(url);
      if (url.endsWith("/start")) {
        return response(null, 302, { location: "/final" });
      }
      finalCalls += 1;
      return finalCalls === 1
        ? response("temporary", 500)
        : response("resolved", 200, { "content-type": "text/plain" });
    },
    sleepImpl: async (delayMs) => {
      nowMs += delayMs;
    },
  });

  assert.deepEqual(requestedUrls, [
    "https://data.example/start",
    "https://data.example/final",
    "https://data.example/final",
  ]);
  assert.deepEqual(validatedUrls, [
    "https://data.example/start",
    "https://data.example/final",
  ]);
  assert.equal(result.resolvedUrl, "https://data.example/final");
  assert.equal(result.diagnostics.redirectCount, 1);
  assert.equal(result.diagnostics.attempts.length, 2);
});

test("public-data retry refuses a default wait that would consume the total budget", async () => {
  let calls = 0;
  let slept = false;

  await assert.rejects(
    fetchPublicDataBytesWithRetry({
      url: "https://data.example/no-budget-left",
      now: () => 0,
      totalBudgetMs: 1_000,
      fetchImpl: async () => {
        calls += 1;
        return response("temporary", 503);
      },
      sleepImpl: async () => {
        slept = true;
      },
    }),
    (error: unknown) =>
      error instanceof PublicDataDownloadError &&
      error.code === "retry_delay_exceeds_budget",
  );

  assert.equal(calls, 1);
  assert.equal(slept, false);
});

test("public-data retry propagates an external abort during backoff without another fetch", async () => {
  const controller = new AbortController();
  const stop = new Error("user stopped the workflow");
  let calls = 0;

  await assert.rejects(
    fetchPublicDataBytesWithRetry({
      url: "https://data.example/stop",
      signal: controller.signal,
      fetchImpl: async () => {
        calls += 1;
        return response("temporary", 500);
      },
      sleepImpl: async () => {
        controller.abort(stop);
      },
    }),
    (error: unknown) => error === stop,
  );

  assert.equal(calls, 1);
});

test("public-data retry propagates a pre-existing abort without calling fetch", async () => {
  const controller = new AbortController();
  const stop = new Error("already stopped");
  controller.abort(stop);
  let calls = 0;

  await assert.rejects(
    fetchPublicDataBytesWithRetry({
      url: "https://data.example/not-called",
      signal: controller.signal,
      fetchImpl: async () => {
        calls += 1;
        return response("unexpected");
      },
    }),
    (error: unknown) => error === stop,
  );
  assert.equal(calls, 0);
});

test("public-data retry interrupts an injected fetch that ignores its signal", async () => {
  const controller = new AbortController();
  const stop = new Error("stop during fetch");

  await assert.rejects(
    fetchPublicDataBytesWithRetry({
      url: "https://data.example/hanging",
      signal: controller.signal,
      fetchImpl: async () => {
        controller.abort(stop);
        return await new Promise<Response>(() => {});
      },
    }),
    (error: unknown) => error === stop,
  );
});

test("public-data retry enforces its total deadline even if injected fetch never settles", async () => {
  await assert.rejects(
    fetchPublicDataBytesWithRetry({
      url: "https://data.example/hanging",
      totalBudgetMs: 10,
      fetchImpl: async () => await new Promise<Response>(() => {}),
    }),
    (error: unknown) =>
      error instanceof PublicDataDownloadError &&
      error.code === "total_budget_exhausted",
  );
});

test("public-data Retry-After parsing supports seconds and HTTP dates", () => {
  const nowMs = Date.parse("2026-08-31T12:00:00.000Z");
  assert.equal(parsePublicDataRetryAfterMs("1.25", nowMs), 1_250);
  assert.equal(
    parsePublicDataRetryAfterMs("Mon, 31 Aug 2026 12:00:04 GMT", nowMs),
    4_000,
  );
  assert.equal(parsePublicDataRetryAfterMs("invalid", nowMs), undefined);
  assert.equal(isRetryablePublicDataHttpStatus(429), true);
  assert.equal(isRetryablePublicDataHttpStatus(503), true);
  assert.equal(isRetryablePublicDataHttpStatus(408), false);
  assert.equal(isRetryablePublicDataHttpStatus(404), false);
});
