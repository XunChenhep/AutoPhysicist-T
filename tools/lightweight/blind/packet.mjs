// Packet of one blind request (blind-procedure.md section 3): request.txt (the exact bytes the engine sent
// through the relay), its sha256, the fixed neutral instruction, the same text in parts that can each be
// read whole, an index, and, when a line is longer than the reading width (READ_SAFE_WIDTH), a byte-equivalent
// wrapped view. Every file is created exclusively; the packet directory must not exist beforehand.
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  ensure, HARNESS_VERSION, PACKET_FORMAT, PART_MAX_BYTES, PART_MAX_LINES, pad, READ_SAFE_WIDTH, READ_TOOL_DOCUMENTED_LINE_CUT, sha256, writeExclusive,
} from "./common.mjs";

/** Lines of a text with their terminators ("\n" or "" for a last line without one); "\r" stays in the content. */
export function splitLines(text) {
  const lines = [];
  let start = 0;
  while (start < text.length) {
    const end = text.indexOf("\n", start);
    if (end < 0) { lines.push({ content: text.slice(start), terminator: "" }); break; }
    lines.push({ content: text.slice(start, end), terminator: "\n" });
    start = end + 1;
  }
  return lines;
}

/** Pieces of at most `width` UTF-16 code units, never splitting a surrogate pair. */
export function segmentsOf(content, width) {
  const segments = [];
  let current = "";
  for (const character of content) {
    if (current.length + character.length > width) { segments.push(current); current = ""; }
    current += character;
  }
  if (current || !segments.length) segments.push(current);
  return segments;
}

/**
 * The reading view: every line of the request, except that a line longer than `width` is broken into
 * segments with an inserted "\n" after each segment but the last. Removing the inserted line breaks gives
 * the request back byte for byte (reconstruct below).
 */
export function readingView(text, width = READ_SAFE_WIDTH) {
  const lines = splitLines(text);
  const view = [];
  const overlong = [];
  lines.forEach((line, index) => {
    const number = index + 1;
    if (line.content.length <= width) {
      view.push({ text: line.content, terminator: line.terminator, line: number, segment: 1, segments: 1, inserted: false });
      return;
    }
    const segments = segmentsOf(line.content, width);
    overlong.push({ line: number, length: line.content.length, segments: segments.length });
    segments.forEach((segment, k) => view.push({ text: segment, terminator: k === segments.length - 1 ? line.terminator : "\n",
      line: number, segment: k + 1, segments: segments.length, inserted: k < segments.length - 1 }));
  });
  return { lines, view, overlong, text: view.map(entry => entry.text + entry.terminator).join("") };
}

/** The request text from the view text and the view lines after which a line break was inserted. */
export function reconstruct(viewText, insertedAfterViewLines) {
  const inserted = new Set(insertedAfterViewLines);
  let result = "";
  splitLines(viewText).forEach((line, index) => { result += line.content + (inserted.has(index + 1) ? "" : line.terminator); });
  return result;
}

/** Consecutive view lines per part: at most PART_MAX_BYTES UTF-8 bytes and PART_MAX_LINES lines. */
export function partsOf(view, maxBytes = PART_MAX_BYTES, maxLines = PART_MAX_LINES) {
  const parts = [];
  let current = null;
  view.forEach((entry, index) => {
    const bytes = Buffer.byteLength(entry.text + entry.terminator, "utf8");
    if (!current || current.bytes + bytes > maxBytes || current.lines >= maxLines) {
      current = { firstViewLine: index + 1, lastViewLine: index, bytes: 0, lines: 0, text: "" };
      parts.push(current);
    }
    current.lastViewLine = index + 1;
    current.bytes += bytes;
    current.lines += 1;
    current.text += entry.text + entry.terminator;
  });
  return parts;
}

const longestLine = text => splitLines(text).reduce((largest, line) => Math.max(largest, line.content.length), 0);

function indexText({ requestBytes, requestSha, lineCount, parts, view, overlong, wrapped }) {
  const out = [`Packet index (${PACKET_FORMAT})`, "",
    `request.txt  ${requestBytes} bytes, ${lineCount} lines, sha256 ${requestSha}`,
    "  The request exactly as the application sent it.", ""];
  if (wrapped) {
    out.push(`Lines of request.txt longer than ${READ_SAFE_WIDTH} characters are broken for reading: a line break is inserted after every`,
      `${READ_SAFE_WIDTH} characters of such a line. request.wrapped.txt holds the whole text in that form; removing the inserted`,
      "line breaks gives request.txt byte for byte. The broken lines:");
    for (const item of overlong) {
      const first = view.findIndex(entry => entry.line === item.line) + 1;
      out.push(`  request.txt line ${item.line} (${item.length} characters) -> request.wrapped.txt lines ${first}-${first + item.segments - 1}`);
    }
    out.push("");
  }
  out.push(`Parts: the same text in ${parts.length} file${parts.length === 1 ? "" : "s"}, in order, each small enough to be read whole.`);
  for (const part of parts) {
    const firstLine = view[part.firstViewLine - 1].line, lastLine = view[part.lastViewLine - 1].line;
    const lines = firstLine === lastLine ? `line ${firstLine}` : `lines ${firstLine}-${lastLine}`;
    const where = wrapped ? `request.wrapped.txt lines ${part.firstViewLine}-${part.lastViewLine} (request.txt ${lines})` : `request.txt ${lines}`;
    out.push(`${part.file}  ${where}  (${part.bytes} bytes)`);
  }
  return `${out.join("\n")}\n`;
}

/**
 * Every file of a packet with its bytes, in the order they are written, computed from the request bytes and
 * the instruction alone. The audit recomputes this to compare what Read results showed with what was
 * registered (never trusting a file an author or anyone else could have changed).
 */
export function packetContents({ requestBytes, instruction }) {
  ensure(Buffer.isBuffer(requestBytes) && requestBytes.length > 0, "EMPTY_REQUEST", "A packet needs the non-empty request bytes.");
  const text = requestBytes.toString("utf8");
  ensure(Buffer.from(text, "utf8").equals(requestBytes), "REQUEST_NOT_UTF8", "The request bytes are not valid UTF-8; the packet would not be byte-exact.");
  const { lines, view, overlong, text: viewText } = readingView(text);
  const wrapped = overlong.length > 0;
  const insertedAfterViewLines = view.flatMap((entry, index) => (entry.inserted ? [index + 1] : []));
  ensure(reconstruct(viewText, insertedAfterViewLines) === text, "VIEW_NOT_EQUIVALENT", "The wrapped view does not reproduce the request.");
  const parts = partsOf(view).map((part, index) => ({ ...part, file: `parts/part-${pad(index + 1, 3)}.txt` }));
  ensure(parts.map(part => part.text).join("") === viewText, "PARTS_NOT_EQUIVALENT", "The parts do not join to the reading text.");
  const requestSha = sha256(requestBytes);
  const index = indexText({ requestBytes: requestBytes.length, requestSha, lineCount: lines.length, parts, view, overlong, wrapped });

  // Author-visible reading files never carry a line wider than the safe width.
  const readable = { "INSTRUCTION.txt": instruction.text.toString("utf8"), "INDEX.txt": index, ...Object.fromEntries(parts.map(part => [part.file, part.text])),
    ...(wrapped ? { "request.wrapped.txt": viewText } : {}) };
  for (const [name, content] of Object.entries(readable))
    ensure(longestLine(content) <= READ_SAFE_WIDTH, "LINE_TOO_WIDE", `${name} has a line wider than ${READ_SAFE_WIDTH} characters.`);
  const files = new Map([["request.txt", requestBytes], ["request.txt.sha256", Buffer.from(`${requestSha}  request.txt\n`, "utf8")], ["INSTRUCTION.txt", instruction.text]]);
  for (const [name, content] of Object.entries(readable)) if (name !== "INSTRUCTION.txt") files.set(name, Buffer.from(content, "utf8"));
  return { text, lines, view, overlong, wrapped, viewText, insertedAfterViewLines, parts, requestSha, files };
}

/**
 * Writes the packet. requestBytes: the UTF-8 bytes of the request text; instruction: loadInstruction().
 * Returns the packet manifest (kept by the coordinator, outside the packet).
 */
/** Existing ancestors must be plain directories. Create only missing parent
 * components, never mkdir an existing Windows drive root. Errors other than
 * a missing component are preserved; a redirected ancestor is rejected before
 * creating anything beneath it. This is an observed fence, not an OS lease. */
async function ensurePacketParent(packetDir) {
  const parent = path.dirname(path.resolve(packetDir)), ancestors = [];
  for (let directory = parent; ; directory = path.dirname(directory)) {
    ancestors.push(directory);
    if (path.dirname(directory) === directory) break;
  }
  for (const directory of ancestors.reverse()) {
    let stat;
    try { stat = await fs.lstat(directory); }
    catch (error) {
      if (error.code !== "ENOENT" || directory === path.parse(parent).root) throw error;
      await fs.mkdir(directory);
      stat = await fs.lstat(directory);
    }
    const real = await fs.realpath(directory);
    ensure(stat.isDirectory() && !stat.isSymbolicLink()
      && (process.platform === "win32" ? real.toLowerCase() === directory.toLowerCase() : real === directory),
    "PACKET_PARENT_NOT_PLAIN", `Packet parent must be an unredirected directory: ${directory}`);
  }
}

export async function writePacket({ packetDir, requestBytes, instruction }) {
  const { text, lines, view, overlong, wrapped, insertedAfterViewLines, parts, requestSha, files: contents } = packetContents({ requestBytes, instruction });
  await ensurePacketParent(packetDir);
  await fs.mkdir(packetDir);
  await fs.mkdir(path.join(packetDir, "parts"));
  const files = {};
  for (const [name, bytes] of contents) {
    await writeExclusive(path.join(packetDir, ...name.split("/")), bytes);
    files[name] = { sha256: sha256(bytes), bytes: bytes.length };
  }

  const channelDifferences = wrapped ? [{ kind: "overlong_lines_wrapped_view", detail:
    `${overlong.length} line(s) of request.txt exceed the reading width of ${READ_SAFE_WIDTH} characters; request.wrapped.txt and the parts break them for reading (a Read tool build that cuts long lines, as older builds documented at ${READ_TOOL_DOCUMENTED_LINE_CUT}, still shows every piece whole).`,
    lines: overlong }] : [];
  return {
    schemaVersion: PACKET_FORMAT, harnessVersion: HARNESS_VERSION, packetDir: path.resolve(packetDir),
    instruction: { version: instruction.version, sha256: instruction.sha256 },
    request: { file: "request.txt", bytes: requestBytes.length, sha256: requestSha, lines: lines.length, longestLine: longestLine(text) },
    readSafeWidth: READ_SAFE_WIDTH, partMaxBytes: PART_MAX_BYTES, partMaxLines: PART_MAX_LINES,
    wrapped: wrapped ? { file: "request.wrapped.txt", sha256: files["request.wrapped.txt"].sha256, insertedAfterViewLines, overlongLines: overlong } : null,
    parts: parts.map(part => ({ file: part.file, sha256: files[part.file].sha256, bytes: part.bytes, viewLines: [part.firstViewLine, part.lastViewLine],
      requestLines: [view[part.firstViewLine - 1].line, view[part.lastViewLine - 1].line] })),
    files, channelDifferences,
  };
}

/**
 * The map from a view line to its request line and segment, recomputed from request.txt (never trusted
 * from a file an author could have changed).
 */
export function viewMap(requestText) {
  const { lines, view } = readingView(requestText);
  return { lines, view };
}
