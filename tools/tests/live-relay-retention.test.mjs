import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  planLiveRelayArchiveCleanup,
  pruneLiveRelayArchive,
  resolveLiveRelayRetentionConfig,
} from "../live-relay-retention.mjs";

function withArchive(testBody) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "autophysicist-relay-retention-"));
  const done = path.join(root, "done");
  fs.mkdirSync(done);
  const resolvedRoot = path.resolve(root);
  if (!resolvedRoot.startsWith(path.resolve(os.tmpdir()) + path.sep)) {
    throw new Error(`Refusing to use unexpected test directory: ${resolvedRoot}`);
  }
  try {
    return testBody(done);
  } finally {
    fs.rmSync(resolvedRoot, { recursive: true, force: true });
  }
}

function writeArchiveFile(done, name, mtimeMs) {
  const filePath = path.join(done, name);
  fs.writeFileSync(filePath, name, "utf8");
  const timestamp = new Date(mtimeMs);
  fs.utimesSync(filePath, timestamp, timestamp);
}

test("retention is disabled unless TTL or maximum count is explicit", () => {
  assert.deepEqual(resolveLiveRelayRetentionConfig(), {
    enabled: false,
    ttlMs: undefined,
    maxRequests: undefined,
    dryRun: false,
  });
});

test("invalid retention values fail closed", () => {
  assert.throws(
    () => resolveLiveRelayRetentionConfig({ AP_LIVE_RELAY_RETENTION_TTL_MS: "1h" }),
    /base-10 integer/,
  );
  assert.throws(
    () => resolveLiveRelayRetentionConfig({ AP_LIVE_RELAY_RETENTION_TTL_MS: "1000" }),
    /base-10 integer/,
  );
  assert.throws(
    () => resolveLiveRelayRetentionConfig({ AP_LIVE_RELAY_RETENTION_MAX_REQUESTS: "0" }),
    /base-10 integer/,
  );
});

test("TTL cleanup keeps a request-response pair when either file is recent", () => withArchive((done) => {
  const nowMs = Date.now();
  writeArchiveFile(done, "req-000001.json", nowMs - 3 * 60 * 60_000);
  writeArchiveFile(done, "resp-000001.txt", nowMs - 30 * 60_000);
  writeArchiveFile(done, "req-000002-timeout.json", nowMs - 3 * 60 * 60_000);

  const config = resolveLiveRelayRetentionConfig({
    AP_LIVE_RELAY_RETENTION_TTL_MS: String(2 * 60 * 60_000),
  });
  const plan = planLiveRelayArchiveCleanup(done, config, nowMs);

  assert.equal(plan.requestGroupsSelected, 1);
  assert.equal(plan.filesSelected, 1);
  assert.match(plan.selectedFiles[0].filePath, /req-000002-timeout\.json$/);
}));

test("maximum count removes complete oldest request groups", () => withArchive((done) => {
  const nowMs = Date.now();
  for (const [id, ageMinutes] of [["000001", 30], ["000002", 20], ["000003", 10]]) {
    writeArchiveFile(done, `req-${id}.json`, nowMs - ageMinutes * 60_000);
    writeArchiveFile(done, `resp-${id}.txt`, nowMs - ageMinutes * 60_000);
  }

  const config = resolveLiveRelayRetentionConfig({
    AP_LIVE_RELAY_RETENTION_MAX_REQUESTS: "2",
  });
  const result = pruneLiveRelayArchive(done, config, nowMs);

  assert.equal(result.requestGroupsSelected, 1);
  assert.equal(result.filesDeleted, 2);
  assert.equal(fs.existsSync(path.join(done, "req-000001.json")), false);
  assert.equal(fs.existsSync(path.join(done, "resp-000001.txt")), false);
  assert.equal(fs.existsSync(path.join(done, "req-000002.json")), true);
}));

test("dry run and unknown files never delete archive content", () => withArchive((done) => {
  const nowMs = Date.now();
  writeArchiveFile(done, "req-000001.json", nowMs - 2 * 60 * 60_000);
  writeArchiveFile(done, "manual-note.txt", nowMs - 2 * 60 * 60_000);
  const config = resolveLiveRelayRetentionConfig({
    AP_LIVE_RELAY_RETENTION_TTL_MS: String(60 * 60_000),
    AP_LIVE_RELAY_RETENTION_DRY_RUN: "true",
  });

  const result = pruneLiveRelayArchive(done, config, nowMs);
  assert.equal(result.filesSelected, 1);
  assert.equal(result.filesDeleted, 0);
  assert.equal(result.ignoredFiles, 1);
  assert.equal(fs.existsSync(path.join(done, "req-000001.json")), true);
  assert.equal(fs.existsSync(path.join(done, "manual-note.txt")), true);
}));

test("technical failure sidecar and author_failed request retain one original TTL group; unknown suffixes remain outside deletion", () => withArchive(done => {
  const now = Date.now();
  writeArchiveFile(done, "req-000001-author_failed.json", now - 3 * 60 * 60_000);
  writeArchiveFile(done, "resp-000001.failure.json", now - 30 * 60_000);
  writeArchiveFile(done, "resp-000001.failure.json.extra", now - 4 * 60 * 60_000);
  const config = resolveLiveRelayRetentionConfig({ AP_LIVE_RELAY_RETENTION_TTL_MS: String(2 * 60 * 60_000) });
  const recent = planLiveRelayArchiveCleanup(done, config, now);
  assert.equal(recent.requestGroupsFound, 1); assert.equal(recent.requestGroupsSelected, 0); assert.equal(recent.ignoredFiles, 1);
  const dry = pruneLiveRelayArchive(done, { ...config, dryRun: true }, now + 3 * 60 * 60_000);
  assert.equal(dry.filesSelected, 2); assert.equal(dry.filesDeleted, 0);
  const result = pruneLiveRelayArchive(done, config, now + 3 * 60 * 60_000);
  assert.equal(result.requestGroupsSelected, 1); assert.equal(result.filesDeleted, 2); assert.deepEqual(result.errors, []);
  assert.deepEqual(fs.readdirSync(done), ["resp-000001.failure.json.extra"]);
}));

test("maximum retention count includes a lone exact failure sidecar without enabling retention by default", () => withArchive(done => {
  const now = Date.now();
  writeArchiveFile(done, "resp-000001.failure.json", now - 3 * 60 * 60_000);
  writeArchiveFile(done, "resp-000002.failure.json", now - 30 * 60_000);
  assert.equal(pruneLiveRelayArchive(done, resolveLiveRelayRetentionConfig(), now).filesDeleted, 0);
  const result = pruneLiveRelayArchive(done, resolveLiveRelayRetentionConfig({ AP_LIVE_RELAY_RETENTION_MAX_REQUESTS: "1" }), now);
  assert.equal(result.requestGroupsFound, 2); assert.equal(result.requestGroupsSelected, 1); assert.equal(result.filesDeleted, 1);
  assert.deepEqual(fs.readdirSync(done), ["resp-000002.failure.json"]);
}));
