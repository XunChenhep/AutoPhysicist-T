import assert from "node:assert/strict";
import test from "node:test";
import { lightweightChatCommand, workspaceChatCommand, workspaceRedoNote } from "../../shared/workspace-chat-command.mjs";

test("workspace chat recognizes exact continue and interruption aliases only", () => {
  for (const text of ["1", " 1\n", "Continue", " CONTINUE ", "继续"]) assert.equal(workspaceChatCommand(text), "continue");
  for (const text of ["Resume", " resume "]) assert.equal(workspaceChatCommand(text), "resume");
  assert.equal(workspaceChatCommand("Recover"), "recover");
  for (const text of ["Pause", "暂停", "安全暂停"]) assert.equal(workspaceChatCommand(text), "pause");
  for (const text of ["Stop", "停止"]) assert.equal(workspaceChatCommand(text), "stop");
  for (const text of ["", " ", "1.0", "01", "1+1", "1. Check the formula", "Continue with v4 observations", "Do not stop", "请继续分析", '{"answer":1}', "start", null, 1])
    assert.equal(workspaceChatCommand(text), null, String(text));
});

test("2 is an explicit redo command with optional current-pass instructions, never inferred from prose", () => {
  for (const text of ["2", " 2\n", "2 Verify the assumptions independently", "2\nCheck the toy boundary cases.\nKeep uncertainty explicit."]) {
    assert.equal(workspaceChatCommand(text), null, "legacy consumers never see the lightweight redo extension");
    assert.equal(lightweightChatCommand(text), "redo");
    const raw = text.slice(text.search(/\S/) + 1).replace(/^(?:\r\n|\s)/, "");
    assert.equal(workspaceRedoNote(text), raw.trim() ? raw : null);
  }
  for (const text of ["2.0", "02", "2+2", "2. Check this", "2Check this", "Redo the last stage", "there are 2 cases", null, 2]) {
    assert.equal(workspaceChatCommand(text), null);
    assert.equal(lightweightChatCommand(text), null);
    assert.equal(workspaceRedoNote(text), null);
  }
  assert.equal(workspaceRedoNote("continue"), null);
  assert.equal(workspaceRedoNote("  2   Keep  indentation.  \n"), "  Keep  indentation.  \n");
  assert.equal(workspaceRedoNote("2\r\n  First line.  \r\nSecond line.\n"), "  First line.  \r\nSecond line.\n");
});

test("lightweight wrapper retains every original command and interruption alias", () => {
  for (const text of ["1", "Continue", "继续", "resume", "recover", "pause", "暂停", "安全暂停", "stop", "停止", "", null])
    assert.equal(lightweightChatCommand(text), workspaceChatCommand(text));
});
