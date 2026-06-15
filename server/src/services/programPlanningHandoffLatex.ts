import {
  field,
  items,
  math,
  mixedText,
  paragraph,
  pathInline,
  rawLatex,
  renderStructuredLatexArtifactBody,
  section,
  sourceTexBlock,
  text,
  type LatexBlock,
  type LatexInline,
} from "./latexArtifactRenderer.js";

type HandoffClaim = {
  id?: string;
  statement?: string;
};

type HandoffFilePreview = {
  relativePath?: string;
  kind?: string;
  role?: string;
  rowCount?: number;
  headers?: string[];
  jsonKeys?: string[];
  contractStatuses?: Array<{ label?: string; status?: string; availableFile?: string; requiredVariables?: string[] }>;
};

export type ProgramPlanningHandoffLike = {
  apiCorrectionLedger?: {
    purpose?: string;
    authorityRule?: string;
    conflictPolicy?: string;
    entries?: Array<{
      sourceStage?: string;
      sourcePath?: string;
      status?: string;
      summary?: string;
      apiAuthoredSignals?: string[];
    }>;
  };
  selectedIdea?: { title?: string };
  selectedPlan?: { title?: string };
  claimEvidence?: {
    claimBoundarySummary?: string;
    allowedClaims?: HandoffClaim[];
    forbiddenClaims?: string[];
  };
  calculationNeed?: {
    status?: string;
    requiredCalculations?: string[];
    expectedOutputs?: string[];
  };
  derivation?: {
    equations?: string[];
    computationTargets?: string[];
    figurePlan?: string[];
  };
  data?: {
    mustRead?: string[];
    readIfNeeded?: string[];
    doNotTreatAsScience?: string[];
    canonicalStatusSummary?: string;
    filePreviews?: HandoffFilePreview[];
  };
  planningRules?: string[];
};

export function renderProgramPlanningHandoffLatexArtifact(handoff: ProgramPlanningHandoffLike): string {
  const blocks: LatexBlock[] = [
    section("Program Planning Handoff"),
    paragraph(
      "Scope. This PDF is a readable view of the machine-readable Program Planning Handoff. The full handoff is stored in JSON. It mechanically summarizes prior API-authored artifacts and local file status for Programming Plan; it does not author new scientific claims.",
    ),
    section("Active API Correction Ledger", 2),
    labeledParagraph("Purpose", mixedText(handoff.apiCorrectionLedger?.purpose || "[not saved]")),
    labeledParagraph("Authority Rule", mixedText(handoff.apiCorrectionLedger?.authorityRule || "[not saved]")),
    labeledParagraph("Conflict Policy", mixedText(handoff.apiCorrectionLedger?.conflictPolicy || "[not saved]")),
    correctionLedgerItems(handoff.apiCorrectionLedger?.entries || []),
    section("Selected Target", 2),
    labeledParagraph("Idea", mixedText(handoff.selectedIdea?.title || "[not saved]")),
    labeledParagraph("Plan", mixedText(handoff.selectedPlan?.title || "[not saved]")),
    section("Claim Boundary", 2),
    paragraph(mixedText(handoff.claimEvidence?.claimBoundarySummary || "[not saved]")),
    section("Allowed Claims", 3),
    stringItems((handoff.claimEvidence?.allowedClaims || []).map((claim) => `${claim.id || "Claim"}: ${claim.statement || "[not saved]"}`)),
    section("Forbidden Claims", 3),
    stringItems(handoff.claimEvidence?.forbiddenClaims || []),
    section("Calculation Needs", 2),
    labeledParagraph("Status", mixedText(handoff.calculationNeed?.status || "[not saved]")),
    section("Required Calculations", 3),
    stringItems(handoff.calculationNeed?.requiredCalculations || []),
    section("Expected Outputs", 3),
    stringItems(handoff.calculationNeed?.expectedOutputs || []),
    section("Accepted Derivation Targets", 2),
    section("Equations", 3),
    ...equationBlocks(handoff.derivation?.equations || []),
    section("Computation Targets", 3),
    stringItems(handoff.derivation?.computationTargets || []),
    section("Figure Plan", 3),
    stringItems(handoff.derivation?.figurePlan || []),
    section("Data Inputs For Programming Plan", 2),
    section("Must Read", 3),
    pathItems(handoff.data?.mustRead || []),
    section("Read If Needed", 3),
    pathItems(handoff.data?.readIfNeeded || []),
    section("Do Not Treat As Science", 3),
    pathItems(handoff.data?.doNotTreatAsScience || []),
    section("Canonical Status", 3),
    canonicalStatusItems(handoff.data?.canonicalStatusSummary || ""),
    section("File Previews", 3),
    filePreviewItems(handoff.data?.filePreviews || []),
    section("Planning Rules", 2),
    stringItems(handoff.planningRules || []),
  ];
  return renderStructuredLatexArtifactBody(blocks);
}

function labeledParagraph(label: string, content: LatexInline[]): LatexBlock {
  return paragraph([rawLatex(`\\textbf{${label}.} `), ...content]);
}

function stringItems(values: string[]): LatexBlock {
  const clean = values.map((value) => String(value ?? "").trim()).filter(Boolean);
  return items(clean.length ? clean.map((value) => mixedText(value)) : []);
}

function pathItems(values: string[]): LatexBlock {
  const clean = values.map((value) => String(value ?? "").trim()).filter(Boolean);
  return items(clean.map((value) => [pathInline(value)]));
}

function equationBlocks(values: string[]): LatexBlock[] {
  const clean = values.map((value) => String(value ?? "").trim()).filter(Boolean);
  if (!clean.length) {
    return [items([])];
  }
  return clean.map((value, index) => sourceTexBlock(value, `Equation ${index + 1}`));
}

function canonicalStatusItems(summary: string): LatexBlock {
  const entries = String(summary || "")
    .split(/\n-\s+/)
    .map((entry) => entry.replace(/^-\s+/, "").trim())
    .filter(Boolean)
    .map((entry) => {
      const label = entry.match(/^([^:]+):/)?.[1]?.trim() || "Data need";
      const status = entry.match(/\bstatus=([^;]+)/)?.[1]?.trim() || "unknown";
      const requiredVariables = entry.match(/\brequiredVariables=([^;]+)/)?.[1]?.trim() || "";
      const guidance = entry.match(/\bguidance=([^;]+)/)?.[1]?.trim() || "";
      const variables = requiredVariables
        .split(/\s*,\s*/)
        .map((variable) => variable.trim())
        .filter(Boolean);
      const line: LatexInline[] = [
        rawLatex("\\textbf{"),
        ...mixedText(label),
        rawLatex(":} "),
        text("status="),
        field(status),
      ];
      if (variables.length) {
        line.push(text("; variables="));
        variables.forEach((variable, index) => {
          if (index > 0) {
            line.push(text(", "));
          }
          line.push(field(variable));
        });
      }
      if (guidance) {
        line.push(text("; guidance="), ...mixedText(guidance));
      }
      return line;
    });
  return items(entries);
}

function filePreviewItems(previews: HandoffFilePreview[]): LatexBlock {
  const entries = previews.map((preview) => {
    const line: LatexInline[] = [
      pathInline(preview.relativePath || "[path missing]"),
      text("; role="),
      field(preview.role || "unknown"),
      text("; kind="),
      field(preview.kind || "unknown"),
    ];
    if (typeof preview.rowCount === "number") {
      line.push(text("; rows="), math(String(preview.rowCount)));
    }
    if (preview.headers?.length) {
      line.push(text("; headers="));
      preview.headers.forEach((header, index) => {
        if (index > 0) {
          line.push(text(", "));
        }
        line.push(field(header));
      });
    }
    if (preview.jsonKeys?.length) {
      line.push(text("; json keys="));
      preview.jsonKeys.forEach((key, index) => {
        if (index > 0) {
          line.push(text(", "));
        }
        line.push(field(key));
      });
    }
    if (preview.contractStatuses?.length) {
      line.push(text("; contracts="));
      preview.contractStatuses.forEach((contract, index) => {
        if (index > 0) {
          line.push(text("; "));
        }
        line.push(...mixedText(contract.label || "contract"), text(":"), field(contract.status || "unknown"));
      });
    }
    return line;
  });
  return items(entries);
}

function correctionLedgerItems(entries: NonNullable<ProgramPlanningHandoffLike["apiCorrectionLedger"]>["entries"]): LatexBlock {
  const clean = (entries || []).map((entry) => {
    const line: LatexInline[] = [
      rawLatex("\\textbf{"),
      ...mixedText(entry.sourceStage || "API check"),
      rawLatex(".} "),
    ];
    if (entry.status) {
      line.push(text("status="), field(entry.status), text("; "));
    }
    if (entry.sourcePath) {
      line.push(text("path="), pathInline(entry.sourcePath), text("; "));
    }
    if (entry.summary) {
      line.push(...mixedText(entry.summary));
    }
    if (entry.apiAuthoredSignals?.length) {
      line.push(text(" Signals: "));
      entry.apiAuthoredSignals.forEach((signal, index) => {
        if (index > 0) {
          line.push(text(" | "));
        }
        line.push(...mixedText(signal));
      });
    }
    return line;
  });
  return items(clean);
}
