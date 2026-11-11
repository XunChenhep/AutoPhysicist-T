import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

if (process.platform !== "win32") {
  throw new Error("Run this build on Windows with Microsoft Edge and the .NET Framework C# compiler.");
}

const root = fileURLToPath(new URL("..", import.meta.url));
const compiler = path.join(process.env.WINDIR, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
await fs.access(compiler);
const svg = await fs.readFile(path.join(root, "public", "favicon.svg"), "utf8");
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = [];
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--disable-background-networking"] });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.route("**/*", route => route.abort());
  await page.setContent('<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>' + svg);
  for (const size of sizes) {
    await page.setViewportSize({ width: size, height: size });
    images.push(await page.screenshot({ omitBackground: true }));
  }
} finally {
  await browser.close();
}

// ICO directory entries point to the PNG rendering at each native Explorer size.
const directory = Buffer.alloc(6 + 16 * sizes.length);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;
for (const [index, size] of sizes.entries()) {
  const entry = 6 + index * 16;
  directory[entry] = directory[entry + 1] = size % 256;
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(images[index].length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += images[index].length;
}

const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-launcher-"));
const icon = path.join(scratch, "autophysicist.ico");
const launcher = path.join(scratch, "start_autophysicist.exe");
try {
  await fs.writeFile(icon, Buffer.concat([directory, ...images]));
  const build = spawnSync(compiler, [
    "/nologo",
    "/target:winexe",
    "/optimize+",
    "/reference:System.Windows.Forms.dll",
    "/win32icon:" + icon,
    "/out:" + launcher,
    path.join(root, "tools", "windows", "StartAutoPhysicist.cs"),
  ], { stdio: "inherit", windowsHide: true });
  if (build.error || build.status !== 0) throw build.error ?? new Error("Windows launcher compilation failed.");
  await fs.copyFile(launcher, path.join(root, "start_autophysicist.exe"));
} finally {
  await fs.rm(icon, { force: true });
  await fs.rm(launcher, { force: true });
  await fs.rmdir(scratch);
}
