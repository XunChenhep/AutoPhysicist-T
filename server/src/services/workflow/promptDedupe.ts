// Pure same-call duplicate removal for prompt copies of engine bootstrap objects and
// feedback-note lists. Nothing here reads scientific content: values are replaced only
// when they are byte-identical to a body already registered in the same call, and a note
// is replaced by a pointer only when it equals, byte for byte, a note the engine itself
// composed from an attached record.

export interface AttachedBodyEntry {
  id: string;
  sha256: string;
  content: string;
}

export interface DuplicateBodyStub {
  $duplicateOf: string;
  sha256: string;
}

export interface ReplaceDuplicatingValuesResult<T extends Record<string, unknown>> {
  body: { [K in keyof T]: T[K] | DuplicateBodyStub };
  replacedKeys: Array<{ key: string; artifactId: string; sha256: string }>;
}

function serializedForms(value: unknown): string[] {
  const pretty = JSON.stringify(value, null, 2);
  return pretty === undefined ? [] : [pretty, `${pretty}\n`];
}

/**
 * Replace every top-level object/array value of `object` whose pretty-printed JSON (with or
 * without a trailing newline, the two forms a file body and a marker body take) equals the
 * content of one attached body with `{ $duplicateOf: <artifact id>, sha256 }`. The first
 * matching entry wins; scalar values are never replaced. The caller keeps the complete
 * object on disk; only its prompt copy is reduced.
 */
export function replaceValuesDuplicatingAttachedBodies<T extends Record<string, unknown>>(
  object: T,
  attachedBodies: ReadonlyArray<AttachedBodyEntry>,
): ReplaceDuplicatingValuesResult<T> {
  const replacedKeys: Array<{ key: string; artifactId: string; sha256: string }> = [];
  const body = { ...object } as { [K in keyof T]: T[K] | DuplicateBodyStub };
  for (const [key, value] of Object.entries(object)) {
    if (!value || typeof value !== "object") {
      continue;
    }
    const forms = serializedForms(value);
    if (!forms.length) {
      continue;
    }
    const match = attachedBodies.find((entry) =>
      forms.some((form) => form === entry.content || form === `${entry.content}\n`),
    );
    if (!match) {
      continue;
    }
    (body as Record<string, unknown>)[key] = { $duplicateOf: match.id, sha256: match.sha256 };
    replacedKeys.push({ key, artifactId: match.id, sha256: match.sha256 });
  }
  return { body, replacedKeys };
}

export interface RenderedFeedbackNotes {
  text: string;
  /** 1-based positions of the notes rendered as a pointer to the attached record. */
  pointerPositions: number[];
}

/**
 * Render a numbered feedback-note list for a prompt. A note that equals, byte for byte
 * (after whitespace compaction), one of `attachedRecordNotes` - notes the engine composed
 * from a record that is attached to the same call - is printed as `pointerLine` instead of
 * its text; every other note is printed exactly as written. The stored notes are untouched.
 */
export function renderFeedbackNotesWithAttachedRecordPointer(options: {
  notes: ReadonlyArray<string>;
  attachedRecordNotes: ReadonlyArray<string>;
  pointerLine: string;
  emptyText: string;
}): RenderedFeedbackNotes {
  const compact = (value: string): string => value.replace(/\s+/g, " ").trim();
  const attached = new Set(options.attachedRecordNotes.map(compact).filter(Boolean));
  const pointerPositions: number[] = [];
  const lines = options.notes.map((note, index) => {
    if (attached.size && attached.has(compact(note))) {
      pointerPositions.push(index + 1);
      return `${index + 1}. ${options.pointerLine}`;
    }
    return `${index + 1}. ${note}`;
  });
  return {
    text: lines.length ? lines.join("\n") : options.emptyText,
    pointerPositions,
  };
}
