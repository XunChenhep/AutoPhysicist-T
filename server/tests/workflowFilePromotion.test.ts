import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promoteValidatedWorkflowFiles } from "../src/services/orchestrator.js";

test("multi-file promotion retains the accepted backup when rollback rename fails", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-promotion-"));
  const sourceOne = path.join(root, "candidate-one.json");
  const sourceTwo = path.join(root, "candidate-two.pdf");
  const targetOne = path.join(root, "accepted-one.json");
  const targetTwo = path.join(root, "accepted-two.pdf");

  try {
    await Promise.all([
      fs.promises.writeFile(sourceOne, "candidate-one", "utf8"),
      fs.promises.writeFile(sourceTwo, "candidate-two", "utf8"),
      fs.promises.writeFile(targetOne, "accepted-one", "utf8"),
      fs.promises.writeFile(targetTwo, "accepted-two", "utf8"),
    ]);

    const injectedRename: typeof fs.promises.rename = async (source, target) => {
      const sourceText = String(source);
      const targetText = String(target);
      if (sourceText.includes(".pending-") && targetText === targetTwo) {
        throw new Error("injected candidate promotion failure");
      }
      if (sourceText.includes(".backup-") && targetText === targetOne) {
        throw new Error("injected rollback failure");
      }
      await fs.promises.rename(source, target);
    };

    await assert.rejects(
      promoteValidatedWorkflowFiles(
        [
          { sourcePath: sourceOne, targetPath: targetOne },
          { sourcePath: sourceTwo, targetPath: targetTwo },
        ],
        { renameFile: injectedRename },
      ),
      (error: unknown) => {
        assert.ok(error instanceof AggregateError);
        assert.match(error.message, /rollback was incomplete/i);
        assert.match(error.message, /backup-/i);
        return true;
      },
    );

    assert.equal(await fs.promises.readFile(targetTwo, "utf8"), "accepted-two");
    await assert.rejects(fs.promises.access(targetOne));
    const retainedBackups = (await fs.promises.readdir(root)).filter((entry) => entry.includes(".backup-"));
    assert.equal(retainedBackups.length, 1);
    assert.equal(
      await fs.promises.readFile(path.join(root, retainedBackups[0]), "utf8"),
      "accepted-one",
    );
    assert.equal((await fs.promises.readdir(root)).some((entry) => entry.includes(".pending-")), false);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("multi-file promotion rolls accepted files back when the commit callback rejects", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-commit-rollback-"));
  const sourceOne = path.join(root, "candidate-one.json");
  const sourceTwo = path.join(root, "candidate-two.pdf");
  const targetOne = path.join(root, "accepted-one.json");
  const targetTwo = path.join(root, "accepted-two.pdf");
  let commitEntered = false;

  try {
    await Promise.all([
      fs.promises.writeFile(sourceOne, "candidate-one", "utf8"),
      fs.promises.writeFile(sourceTwo, "candidate-two", "utf8"),
      fs.promises.writeFile(targetOne, "accepted-one", "utf8"),
      fs.promises.writeFile(targetTwo, "accepted-two", "utf8"),
    ]);

    await assert.rejects(
      promoteValidatedWorkflowFiles(
        [
          { sourcePath: sourceOne, targetPath: targetOne },
          { sourcePath: sourceTwo, targetPath: targetTwo },
        ],
        {
          commit: async () => {
            commitEntered = true;
            assert.equal(await fs.promises.readFile(targetOne, "utf8"), "candidate-one");
            assert.equal(await fs.promises.readFile(targetTwo, "utf8"), "candidate-two");
            throw new Error("injected session save failure");
          },
        },
      ),
      /injected session save failure/,
    );

    assert.equal(commitEntered, true);
    assert.equal(await fs.promises.readFile(targetOne, "utf8"), "accepted-one");
    assert.equal(await fs.promises.readFile(targetTwo, "utf8"), "accepted-two");
    const directoryEntries = await fs.promises.readdir(root);
    assert.equal(directoryEntries.some((entry) => entry.includes(".pending-")), false);
    assert.equal(directoryEntries.some((entry) => entry.includes(".backup-")), false);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("overlapping promotions hold the keyed file lock through commit", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-promotion-lock-"));
  const targetOne = path.join(root, "accepted-one.json");
  const targetTwo = path.join(root, "accepted-two.pdf");
  const firstSourceOne = path.join(root, "first-one.json");
  const firstSourceTwo = path.join(root, "first-two.pdf");
  const secondSourceOne = path.join(root, "second-one.json");
  const secondSourceTwo = path.join(root, "second-two.pdf");
  const events: string[] = [];
  let releaseFirst!: () => void;
  const firstBarrier = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let markFirstCommitEntered!: () => void;
  const firstCommitEntered = new Promise<void>((resolve) => {
    markFirstCommitEntered = resolve;
  });
  let secondCommitEntered = false;

  try {
    await Promise.all([
      fs.promises.writeFile(targetOne, "accepted-one", "utf8"),
      fs.promises.writeFile(targetTwo, "accepted-two", "utf8"),
      fs.promises.writeFile(firstSourceOne, "first-one", "utf8"),
      fs.promises.writeFile(firstSourceTwo, "first-two", "utf8"),
      fs.promises.writeFile(secondSourceOne, "second-one", "utf8"),
      fs.promises.writeFile(secondSourceTwo, "second-two", "utf8"),
    ]);

    const firstPromotion = promoteValidatedWorkflowFiles(
      [
        { sourcePath: firstSourceOne, targetPath: targetOne },
        { sourcePath: firstSourceTwo, targetPath: targetTwo },
      ],
      {
        commit: async () => {
          events.push("first-enter");
          markFirstCommitEntered();
          await firstBarrier;
          events.push("first-exit");
          return "first";
        },
      },
    );
    await firstCommitEntered;

    const secondPromotion = promoteValidatedWorkflowFiles(
      [
        { sourcePath: secondSourceOne, targetPath: targetOne },
        { sourcePath: secondSourceTwo, targetPath: targetTwo },
      ],
      {
        commit: async () => {
          secondCommitEntered = true;
          events.push("second");
          return "second";
        },
      },
    );

    for (let attempt = 0; attempt < 50; attempt += 1) {
      const preparedCount = (await fs.promises.readdir(root))
        .filter((entry) => entry.includes(".pending-")).length;
      if (preparedCount === 2) {
        break;
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    assert.equal(
      (await fs.promises.readdir(root)).filter((entry) => entry.includes(".pending-")).length,
      2,
      "the second transaction should finish preparing before the first commit is released",
    );
    assert.equal(secondCommitEntered, false);
    assert.equal(await fs.promises.readFile(targetOne, "utf8"), "first-one");
    assert.equal(await fs.promises.readFile(targetTwo, "utf8"), "first-two");

    releaseFirst();
    assert.deepEqual(await Promise.all([firstPromotion, secondPromotion]), ["first", "second"]);
    assert.deepEqual(events, ["first-enter", "first-exit", "second"]);
    assert.equal(await fs.promises.readFile(targetOne, "utf8"), "second-one");
    assert.equal(await fs.promises.readFile(targetTwo, "utf8"), "second-two");
  } finally {
    releaseFirst();
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("multi-file promotion cleans prepared candidates when a later source copy fails", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-prepare-"));
  const sourceOne = path.join(root, "candidate-one.json");
  const missingSource = path.join(root, "missing-candidate.pdf");
  const targetOne = path.join(root, "accepted-one.json");
  const targetTwo = path.join(root, "accepted-two.pdf");

  try {
    await Promise.all([
      fs.promises.writeFile(sourceOne, "candidate-one", "utf8"),
      fs.promises.writeFile(targetOne, "accepted-one", "utf8"),
      fs.promises.writeFile(targetTwo, "accepted-two", "utf8"),
    ]);

    await assert.rejects(
      promoteValidatedWorkflowFiles([
        { sourcePath: sourceOne, targetPath: targetOne },
        { sourcePath: missingSource, targetPath: targetTwo },
      ]),
      /ENOENT/,
    );

    assert.equal(await fs.promises.readFile(targetOne, "utf8"), "accepted-one");
    assert.equal(await fs.promises.readFile(targetTwo, "utf8"), "accepted-two");
    assert.equal((await fs.promises.readdir(root)).some((entry) => entry.includes(".pending-")), false);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});
