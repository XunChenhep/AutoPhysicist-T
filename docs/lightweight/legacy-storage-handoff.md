# Historical storage handoff (M14)

This supplements `file-handoff.md` for the storage-only second source. It does not restore the retired scientific protocol or add a scientific acceptance condition.

## Registered source and read-only display

`LegacyTaskReader` uses only explicitly registered, plain-directory roots. The application main root and any external roots are preparation inputs; research tests use owned copies of the frozen M1 roots, never the originals. A selection identifies root key, session ID, revision and wire SHA-256. A source change requires a fresh preview; a duplicate ID across roots is not resolved by taking the first root. Historical JSON, compact blobs and original errors remain source material, not commands.

The startup index is frozen under the new lightweight root. With an explicitly prepared index binding, startup verifies the exact file digest, registered root/snapshot pins and a registry digest that also binds the actual resolved root paths, without hydrating historical science; missing, mismatched or damaged data is reported and never silently rebuilt. Reusing a key and snapshot label on a different directory does not satisfy that binding. Ordinary unbound startup retains the existing deterministic build. GET does not rebuild the index. Optional index failures cannot replace a successful normal controller result. Damaged nested metadata is reported as a storage limitation. A sidebar `legacyIndexStorage` directory identifies a read-only historical summary; it neither fabricates the retired protocol nor authorizes a source selection. Export actions require the separately verified current source identity.

Historical export routes are GET-only and pinned to the selected root/session/revision/wire digest. They read saved files and original receipts; they never compile, regenerate, repair or write a historical scientific record. The presentation recipe is labelled historical rather than silently made current. Download and Copy Path use the actual saved file. Normal tasks keep their original routes.

## Export into a new linked run

Creation exports an explicit saved boundary into staging and publishes the new task by rename. The new task has its own ID, authors, settings, calls and Auto-off checkpoint. The historical origin is unchanged. A saved nonaccepted, failed, undetermined or incomplete boundary may be inherited, with the original status and limitations visible. SHA/provenance inconsistencies are disclosed; true read I/O failures are not replaced with empty source data.

`inherited/` contains the inheritance list, machine record, lineage and manifest; source/evidence/note/program copies; stage artifacts; saved presentation files; and rejected raw replies marked as historical unaccepted material. Old prompts are listed by path, not inherited as author instructions. Records after the chosen boundary are listed as existing, not supplied as the new run's upstream work. Historical manuscripts are revision material, not the current manuscript.

Fields larger than 64 KiB are externalized without truncation. The artifact stores a mechanical reference to an exact UTF-8 or JSON field copy, and the manifest records its field path, encoding and `rewriteContent`. Reconstruction must reproduce the original canonical content. Nonstandard original byte serialization is retained separately. This is a representation transform, not a limit on scientific text or a new forward gate.

Ancestor ownership requires a contiguous explicit inherited-prefix proof with pinned source revision/snapshot and canonical identity. Stable artifact ID or equal SHA alone is insufficient. Unproven earlier ownership retains the nearest proven storing task and an explicit limitation, not an invented ancestral author.

## Requests, accounting and local records

A historical source need not have a lightweight `delivery.json`. `InheritedStage.storageOrigin` binds each storage-only stage to its explicit stage/root/session/revision/wire/snapshot pins. Later lightweight links keep those pins while relocating material references through the same actual writer map; the top-level parent, new calls and own budget remain the actual current lightweight run. Invalid markers never fall back to a guessed source; older marker-free direct exports are compatible only through their existing explicit direct-source pins. Requests supply the inherited original body/files and saved presentation paths. They do not construct a delivery receipt, accepted state or scientific pass. Missing bodies are disclosed; existing-file I/O failures remain failures. Ordinary lightweight deliveries keep their existing path.

The retired controller's `totalRequests` counts reservations and can increase before a provider request is sent. Even a valid nonnegative value therefore does not establish requests sent. Without explicit dispatch measurements, historical requests sent and calls without usage are `null` with a reason, never replaced by zero, the reservation counter or the number of saved attempts. The original scalar counter is retained and labelled as recorded, not measured dispatch. Tokens, cost and active time without historical measurements remain unknown. Cumulative unknowns remain unknown; a new run's own budget uses its own measured calls, not inherited unknown counts.

Historical code-related strings and original program records do not imply that this run executed a program. Requests and Final Report local records distinguish those original paths from current execution receipts. Review judgements remain historical, to be rechecked. Workflow completion means that all stages after the chosen boundary were delivered, with inherited and current stage counts reported separately.

## Evidence scope

The M14 focused reader/index/export/provenance, first-request and frontend/browser checks are development evidence. Final whole-layer, 76-task regression, fault injection and M15 scientific runs are separately recorded; neither a passing export nor a compiled PDF establishes scientific correctness or journal readiness.
