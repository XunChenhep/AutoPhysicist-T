import type { DataReadingView } from "../shared/data-reading-progress";

export function V4ReadingProgress({ value }: { value: DataReadingView | null | undefined }) {
  if (!value?.totalResources) return null;
  const next = value.next === "waiting_current_request" ? "The current request is still pending. No additional request is started here."
    : value.next === "capacity_hold" ? "Reading and final assessment do not fit the remaining allowance or time. Keep this checkpoint for inspection; no allowance has been renewed."
    : value.next === "inspect_hold" ? "Inspect the recorded preparation problem before retrying this stage."
    : value.next === "continue_reading" ? "The next step supplies unfinished sources and their prior notes again. Continuation checks the complete input and reserves room for a final assessment before sending."
    : "Declared reading is complete. The next step assesses scientific usability; completion alone does not establish support.";
  return <details className="workflow-action-card" open>
    <summary><strong>Data Intake reading · {value.completeResources}/{value.totalResources} sources complete</strong></summary>
    <p>{next}</p>
    <p className="muted">{value.remaining.requests} request slots and {value.remaining.artifactAccess} material-access slots remain in the original shared allowance.</p>
    {value.reason && <p role="status">{value.reason}</p>}
    <p className="muted">Ranges are authors' declarations across the linked reading history, not proof of comprehension or scientific validity.</p>
    {value.resources.map(resource => <details key={resource.resourceArtifactId}>
      <summary>{resource.readRanges.map(file => file.fileName).join(", ")} · {resource.completion} · {resource.readUtf16Length}/{resource.utf16Length} text units</summary>
      {typeof resource.incompleteReason === "string" && <p>{resource.incompleteReason}</p>}
      <ul>{resource.readRanges.map(file => <li key={file.fileName}>{file.fileName}: {file.ranges.length ? file.ranges.map(range => `[${range.start}, ${range.end})`).join(", ") : "no declared reading"}</li>)}</ul>
    </details>)}
  </details>;
}
