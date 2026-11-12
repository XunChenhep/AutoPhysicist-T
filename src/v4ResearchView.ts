import type { V4Session } from "../server/src/v4/types";
import { retainV4Snapshot, v4SessionIdFromSearch } from "./v4ControlLabClient";

/** The regular workspace never adopts mock/legacy sessions, even via a stale URL. */
export function retainV4ResearchSnapshot(current: V4Session | null, incoming: V4Session, expectedId: string): V4Session | null {
  return incoming.stageProtocolId === "manual-research-v1" ? retainV4Snapshot(current, incoming, expectedId) : current;
}

export function v4ResearchHref(href: string, id: string | null): string {
  const url = new URL(href);
  url.searchParams.delete("v4ControlTest"); url.searchParams.delete("legacyResearch");
  if (id) { v4SessionIdFromSearch(`?session=${encodeURIComponent(id)}`); url.searchParams.set("session", id); }
  else url.searchParams.delete("session");
  return url.toString();
}

export const v4ResearchStatusLabels: Record<string, string> = {
  ready: "就绪", running: "运行中", paused: "已暂停", terminal: "已结案", not_started: "未开始",
  active: "当前阶段", accepted: "已接受", skipped: "按规则跳过", failed: "未通过", not_executed: "未执行",
  dispatching: "准备中", waiting_manual: "等待 API 回答", response_recorded: "回答已记录", rejected: "回答未接受", outcome_unknown: "结果未知",
};
export const v4ResearchTerminalLabels: Record<string, string> = {
  manuscript_candidate: "稿件候选 · 待独立评估", evidence_insufficient: "证据不足结案", invalid_premise: "前提失效结案",
  technical_stop: "技术停止 · 无科学结论", cancelled: "用户停止 · 无科学结论",
};
export function v4StageVisualStatus(value: string | undefined): string {
  return ({ accepted: "done", active: "current", skipped: "skipped", failed: "failed", not_executed: "skipped" } as Record<string, string>)[value ?? ""] ?? "upcoming";
}

export interface V4UploadedFileView {
  key: string; artifactId: string; fileName: string | null; rawBytes: number | null; mediaType: string | null;
  sourceIndex: number | null; origin: "source" | "external_evidence"; knownFile: boolean;
}
/** Display only recorded metadata. A package is not one file; unreadable metadata is explicitly unknown. */
export function v4UploadedFiles(session: V4Session | null): V4UploadedFileView[] {
  if (!session) return [];
  const seeds = session.artifacts.filter(item => item.author === "user_seed");
  const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  const rows: V4UploadedFileView[] = [];
  const add = (artifactId: string, key: string, value: unknown, origin: V4UploadedFileView["origin"], sourceIndex: number | null) => {
    const knownFile = object(value) && typeof value.fileName === "string" && Boolean(value.fileName.trim())
      && typeof value.mediaType === "string" && Boolean(value.mediaType.trim()) && Number.isSafeInteger(value.rawBytes) && Number(value.rawBytes) >= 0;
    rows.push({ key, artifactId, origin, knownFile, fileName: knownFile ? value.fileName as string : null,
      rawBytes: knownFile ? value.rawBytes as number : null, mediaType: knownFile ? value.mediaType as string : null,
      sourceIndex: knownFile ? sourceIndex : null });
  };
  for (const seed of seeds) {
    if (seeds.length === 1 && seed.content.schemaVersion === "v4-source-package-v1" && Array.isArray(seed.content.files) && seed.content.files.length)
      seed.content.files.forEach((file, index) => add(seed.id, `${seed.id}:file:${index}`, file, "source", index));
    else add(seed.id, `${seed.id}:unknown`, null, "source", null);
  }
  for (const artifact of session.artifacts.filter(item => item.kind === "external_evidence"))
    add(artifact.id, artifact.id, artifact.content.schemaVersion === "v4-external-evidence-v1" ? artifact.content.record : null, "external_evidence", null);
  return rows;
}
