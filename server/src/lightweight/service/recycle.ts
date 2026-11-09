import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/** The Shell has a recycle-only operation. An unavailable Recycle Bin is an error. */
export async function recycleTaskDirectory(root: string): Promise<void> {
  if (process.platform !== "win32") throw new Error("The Windows Recycle Bin is unavailable on this host.");
  const windows = process.env.SystemRoot;
  if (!windows || !path.isAbsolute(windows)) throw new Error("The Windows system directory could not be located.");
  const powershell = path.join(windows, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = fileURLToPath(new URL("../../../../tools/recycle-task-directory.ps1", import.meta.url));
  try {
    await promisify(execFile)(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-File", script, "-Target", root],
      { windowsHide: true, timeout: 120_000, maxBuffer: 32 * 1024 });
  } catch (error) {
    const detail = (error as { stderr?: string }).stderr?.trim();
    throw new Error(detail || "Windows did not confirm the move to the Recycle Bin.", { cause: error });
  }
}
