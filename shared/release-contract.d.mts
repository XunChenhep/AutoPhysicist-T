export interface ReleaseContract {
  schemaVersion: "autophysicist-release-contract-v1";
  application: "autophysicist";
  packageVersion: string;
  sourceFingerprint: string;
  workflowFingerprint: string;
  capacityFingerprint: string;
  fingerprint: string;
  sourceFileCount: number;
  modelCapacity: {
    id: string;
    contextTokens: number;
    maxOutputTokens: number;
    safetyTokens: number;
    responseBytes: number;
    httpJsonBytes: number;
  };
}
export const RELEASE_CONTRACT_SCHEMA: "autophysicist-release-contract-v1";
export class ReleaseContractMismatchError extends Error { constructor(message: string); }
export function validateReleaseContract(value: unknown): value is ReleaseContract;
export function assertReleaseCompatibility(expected: unknown, actual: unknown): void;
