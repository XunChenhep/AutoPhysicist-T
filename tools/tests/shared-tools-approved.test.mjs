// The shared relay and guard tools are not frozen objects, but a change to them needs the owner's explicit consent
// (implementation plan section 7; docs/lightweight/freeze-register.md, "共享工具的改动"). The register lists the approved
// version of each by its sha256 with the line endings normalised (no byte order mark, CRLF as LF, as the freeze register
// does), and this test fails on any other version: a change made without consent is seen at the stop point. Post-M8
// review: the tests of the finish-reason switch (live-relay-response.test.mjs, v4HumanRelayUsage.test.ts) check the
// completion byte for byte, but the relay's /__status and log only for the switch's own traces. A change the owner
// approved records its new sha256 in the register together with the change.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const REGISTER = "docs/lightweight/freeze-register.md";
const SHARED_TOOLS = ["tools/live-api-relay.mjs", "tools/live-relay-response.mjs", "tools/manual-driver-guard.mjs"];

const normalizedSha256 = (bytes) => createHash("sha256")
  .update(bytes.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), "utf8").digest("hex");

/** The rows "| `tools/<file>` | <sha256> | ..." of the register's table of approved versions. */
function approvedVersions() {
  const text = fs.readFileSync(path.join(projectRoot, REGISTER), "utf8");
  return [...text.matchAll(/^\| `(tools\/[^`|]+)` \| ([0-9a-f]{64}) \|/gm)].map(([, file, sha256]) => ({ file, sha256 }));
}

test("the shared relay and guard tools are the versions the owner approved (freeze-register.md, sha256 with normalised line endings)", () => {
  const approved = approvedVersions();
  assert.deepEqual(approved.map(row => row.file), SHARED_TOOLS, `${REGISTER} lists the approved version of each shared tool, once`);
  for (const { file, sha256 } of approved) {
    assert.equal(normalizedSha256(fs.readFileSync(path.join(projectRoot, file))), sha256,
      `${file} is not the version approved in ${REGISTER} ("共享工具的改动"): a change needs the owner's explicit consent, and the approved change records its sha256 there`);
  }
});

test("the sha256 of a shared tool normalises only a byte order mark and CRLF line endings", () => {
  assert.equal(normalizedSha256(Buffer.from("\uFEFFa\r\nb\r\n")), normalizedSha256(Buffer.from("a\nb\n")));
  assert.notEqual(normalizedSha256(Buffer.from("a\nb\n")), normalizedSha256(Buffer.from("a\nb \n")), "any other byte counts");
  assert.notEqual(normalizedSha256(Buffer.from("a\rb\n")), normalizedSha256(Buffer.from("a\nb\n")), "a lone CR is not a line ending");
});
