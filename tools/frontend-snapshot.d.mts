import type { ReleaseContract } from '../shared/release-contract.mjs';
export const SNAPSHOT_MANIFEST: string;
export const SNAPSHOT_SCHEMA: string;
export const SNAPSHOT_LIMITS: Readonly<{ maxFiles: number; maxBytes: number; maxManifestBytes: number }>;
export function writeFrontendSnapshotManifest(directory: string, releaseContract: ReleaseContract, projectRoot?: string): Promise<unknown>;
