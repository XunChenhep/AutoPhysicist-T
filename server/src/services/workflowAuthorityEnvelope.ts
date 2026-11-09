export interface WorkflowAuthorityPointer {
  artifactId: string;
  stage: string;
  artifactPath: string | null;
  role: string;
}

export interface WorkflowDataAuthorityEnvelope {
  schemaVersion: "autophysicist-workflow-data-authority-envelope-v1";
  envelopeAuthorship: "local_transport_only";
  baseline: {
    artifactId: string;
    title: string;
    dataRequired: boolean;
    role: "upstream_workflow_snapshot";
    exactArtifact: unknown;
  };
  authorityPointers: WorkflowAuthorityPointer[];
  correctionLedgerPath: string | null;
  operationalInputPolicy: {
    excludedFromAutomaticPreparedInputRegistration: string[];
    reason: string;
  };
  resolutionPolicy: string[];
}

export function buildWorkflowDataAuthorityEnvelope(options: {
  baselineArtifact: unknown;
  baselineArtifactId: string;
  baselineTitle: string;
  dataRequired: boolean;
  authorityPointers: WorkflowAuthorityPointer[];
  correctionLedgerPath?: string | null;
  excludedOperationalPaths?: string[];
}): WorkflowDataAuthorityEnvelope {
  return {
    schemaVersion: "autophysicist-workflow-data-authority-envelope-v1",
    envelopeAuthorship: "local_transport_only",
    baseline: {
      artifactId: options.baselineArtifactId,
      title: options.baselineTitle,
      dataRequired: options.dataRequired,
      role: "upstream_workflow_snapshot",
      exactArtifact: options.baselineArtifact,
    },
    authorityPointers: options.authorityPointers.map((pointer) => ({ ...pointer })),
    correctionLedgerPath: options.correctionLedgerPath ?? null,
    operationalInputPolicy: {
      excludedFromAutomaticPreparedInputRegistration: Array.from(
        new Set(options.excludedOperationalPaths ?? []),
      ),
      reason:
        "These paths are earlier workflow-operation outputs. They remain preserved inside the exact baseline for provenance but are not automatically re-registered as prepared scientific inputs.",
    },
    resolutionPolicy: [
      "The envelope records provenance and exact artifact locations only. Local code does not decide scientific authority, correctness, or conflict resolution.",
      "The baseline is an upstream workflow snapshot, not a downstream reconciliation and not a claim that every embedded statement remains current.",
      "The API must read the relevant exact authority artifacts, identify every material conflict with the baseline, and record an explicit disposition in its output conflicts field.",
      "Later API-authored review, check, handoff, and accepted plan artifacts control their declared downstream scope when they explicitly revise or prohibit older wording.",
      "If exact API-authored authorities remain genuinely inconsistent, the API must preserve the conflict and select an upstream repair route rather than silently choosing or locally rewriting science.",
    ],
  };
}
