import type { ReleaseContract } from "../../../shared/release-contract.mjs";
import { GENERATED_BACKEND_RELEASE_CONTRACT } from "../generated/releaseContract.generated.js";

/** Compiled into this backend snapshot; never read the current source stamp at runtime. */
export const BACKEND_RELEASE_CONTRACT: Readonly<ReleaseContract> = Object.freeze({
  ...GENERATED_BACKEND_RELEASE_CONTRACT,
  modelCapacity: Object.freeze({ ...GENERATED_BACKEND_RELEASE_CONTRACT.modelCapacity }),
});
