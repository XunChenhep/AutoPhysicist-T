// V2 layer, not in the quick layer (a real process and, on Windows, a PowerShell process listing): the removal of a test's temporary
// directory (helpers/taskFixture.ts removeTempDirectory; M11a review fix, batch 2). A V2 run once left %TEMP%\ap-lightweight-test-*
// with only the crash case's working/long.py in it: on Windows a process whose working directory lies in working/ makes the removal
// of that directory fail with EBUSY, and fs.rm then leaves exactly that directory and its files (it goes into a directory only on
// ENOTEMPTY). The old cleanup (fs.rm alone) left it silently for later; the helper names the processes whose command line names the
// directory, ends them, removes the directory and fails with what held it. Nothing touches the network.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { beforeRemoval, removeTempDirectory, tempDirectory, TEMP_PREFIX } from "../helpers/taskFixture.js";

const exists = (target: string) => fs.lstat(target).then(() => true, () => false);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; } };

test("a process whose working directory lies in a test's temporary directory: fs.rm alone leaves the directory with its files (Windows), the helper names the process, ends it, removes the directory and fails with the cause", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), TEMP_PREFIX));
  const working = path.join(directory, "lw-synthetic", "working");
  await fs.mkdir(working, { recursive: true });
  await fs.writeFile(path.join(working, "long.py"), "# synthetic program file\n");
  await fs.writeFile(path.join(directory, "lw-synthetic", "other.txt"), "synthetic\n");
  // A process started in working/, naming the directory in its command line (as a program run names its task's files).
  const holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", path.join(working, "long.py")], { cwd: working, stdio: "ignore", windowsHide: true });
  t.after(async () => {
    try { holder.kill(); } catch { /* ended */ }
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined);
  });
  await new Promise<void>((resolve, reject) => { holder.once("spawn", () => resolve()); holder.once("error", reject); });
  if (process.platform === "win32") {
    // The old cleanup: the removal fails and leaves exactly working/ and its file (the shape the V2 run left).
    await assert.rejects(fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }), /EBUSY|EPERM/);
    assert.deepEqual([await exists(path.join(working, "long.py")), await exists(path.join(directory, "lw-synthetic", "other.txt"))], [true, false], "only working/ with its file is left");
    await assert.rejects(removeTempDirectory(directory), (error: Error) => {
      assert.match(error.message, new RegExp(`^The temporary directory .*${path.basename(directory)} could not be removed after the test \\(.*(?:EBUSY|EPERM)`));
      assert.match(error.message, new RegExp(`processes naming it, now ended: ${holder.pid} [^|]*${path.basename(directory)}`));
      assert.match(error.message, /removed on the second attempt\.$/);
      return true;
    });
    assert.equal(await exists(directory), false, "the directory is removed");
    for (let waited = 0; alive(holder.pid!) && waited < 10_000; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(alive(holder.pid!), false, "the process that held it was ended");
  } else {
    await removeTempDirectory(directory);
    assert.equal(await exists(directory), false, "elsewhere a working directory does not hold the removal");
  }
});

// beforeRemoval: t.after hooks run in the order they are added, so a check the test adds after its temporary directory was made runs
// only through beforeRemoval before the removal (the crash case of python.real.v2.ts checks the program's PIDs there).
const seenByCheck: { by: "check" | "later hook"; directory: string; existed: boolean; inside: boolean }[] = [];
test("beforeRemoval (1 of 2): a check registered for a path inside a test's temporary directory runs before the directory is removed", async t => {
  const directory = await tempDirectory(t);
  const inside = path.join(directory, "lw-synthetic");
  await fs.mkdir(inside);
  t.after(async () => { seenByCheck.push({ by: "later hook", directory, existed: await exists(directory), inside: await exists(inside) }); });
  beforeRemoval(inside, async () => { seenByCheck.push({ by: "check", directory, existed: await exists(directory), inside: await exists(inside) }); });
});
test("beforeRemoval (2 of 2): the check saw the directory still there, before the removal and before the test's own later hook, which ran after it; the directory is gone", async () => {
  assert.deepEqual(seenByCheck.map(item => [item.by, item.existed, item.inside]), [["check", true, true], ["later hook", false, false]]);
  assert.equal(await exists(seenByCheck[0].directory), false);
});
