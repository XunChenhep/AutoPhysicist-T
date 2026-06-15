# AutoPhysicist Data Acquisition Architecture

## Goal

Upgrade AutoPhysicist from a local PDF-first extractor into a contract-driven data acquisition system that can:

- discover relevant external scholarly and dataset sources,
- download structured assets and figures,
- extract numerical evidence from tables and figures,
- normalize that evidence into canonical candidate datasets,
- validate provenance, semantics, units, and readiness before Program uses the data.

This design must remain generic. It must not be tailored to one paper, one topic, or one figure layout.

## Current Baseline

The current workflow already supports:

- local document text parsing for numeric table-like blocks,
- vector PDF figure point extraction,
- raster fallback point-cloud extraction,
- figure caption and word-box recovery,
- figure-side semantic scaffolds:
  - normalization audit,
  - series mapping,
  - axis calibration,
  - observable isolation,
- provisional semantic candidate CSV generation,
- canonical status gating before Program.

Current entry points:

- Data materialization entry: `server/src/services/orchestrator.ts`
- Extractor script launch: `materializeWorkflowDataArtifact(...)`
- Current local extractor script: `autophysicist-output/<session>/data/extract_data.py`

Current limitations:

- source discovery is weak outside uploaded papers,
- structured remote datasets are not first-class acquisition targets,
- downloaded figures/supplements are not managed as explicit assets,
- table extraction is mostly heuristic,
- semantic normalization still depends heavily on figure scaffolds,
- provenance confidence is not rich enough for automated source ranking.

## Target Design

The new Data stage should be organized as five deterministic layers.

### 1. Source Discovery

Input:

- dataset contracts,
- selected idea and plan,
- cited uploaded paper summary,
- literature references.

Output:

- ranked source candidates for each dataset contract.

Responsibilities:

- search arXiv, INSPIRE, Crossref, publisher pages, and known dataset repositories,
- detect supplement links, appendix PDFs, figure-hosted images, CSV/JSON/XLSX attachments,
- map each candidate source to one or more dataset contracts,
- record provenance confidence and source type.

### 2. Acquisition

Input:

- source candidates selected for retrieval.

Output:

- locally cached assets with checksums and metadata.

Responsibilities:

- download PDFs, images, CSV, JSON, XLSX, ZIP, and plain-text supplements,
- deduplicate by normalized URL plus checksum,
- persist acquisition metadata,
- preserve source URL, title, DOI, arXiv ID, and retrieval timestamp,
- avoid duplicate fetches across reruns.

### 3. Extraction

Input:

- acquired assets plus uploaded documents.

Output:

- raw evidence entries.

Responsibilities:

- parse structured files directly when possible,
- extract table blocks from text and PDF layout,
- digitize vector and raster figures,
- recover caption, panel labels, axis text, legend hints, and OCR word boxes,
- generate raw evidence files with explicit asset lineage.

### 4. Normalization

Input:

- raw evidence entries and dataset contracts.

Output:

- canonical candidate datasets and sidecar audits.

Responsibilities:

- infer which evidence supports each contract,
- align figure series to observables,
- calibrate axes,
- build semantic candidate CSV files with physical column names,
- keep all candidate outputs explicitly marked unvalidated.

### 5. Validation

Input:

- canonical candidates and raw evidence.

Output:

- contract-level readiness states consumed by Program.

Responsibilities:

- check provenance support,
- verify variable coverage,
- verify units and uncertainty columns,
- detect unsupported-by-uploaded-documents vs raw-evidence-only vs candidate-extracted-unvalidated,
- decide which assets are safe for Program consumption.

## New Service Modules

Add the following server-side services.

### `server/src/services/dataSourceSearch.ts`

Responsibilities:

- generate contract-specific source queries,
- search scholarly and data endpoints,
- normalize results into `DataSourceCandidate` records,
- rank candidates by relevance and trust.

### `server/src/services/dataAcquisition.ts`

Responsibilities:

- download and cache remote assets,
- assign local storage paths,
- maintain checksum and fetch metadata,
- provide safe retry and timeout behavior.

### `server/src/services/structuredDataExtraction.ts`

Responsibilities:

- parse CSV, JSON, XLSX, and ZIP-contained structured files,
- recover headers and schema candidates,
- emit raw evidence entries directly when structure is strong.

### `server/src/services/figureDigitizer.ts`

Responsibilities:

- move the current figure-specific logic out of the monolithic orchestrator,
- handle vector extraction, raster fallback, OCR word boxes, panel isolation, and semantic candidate generation,
- expose reusable digitization functions for both uploaded and downloaded assets.

### `server/src/services/datasetValidation.ts`

Responsibilities:

- validate candidate datasets against contracts,
- emit contract readiness summaries,
- produce machine-readable validation reports used by Program planning.

## Suggested Data Model Extensions

Extend the workflow model with first-class source and acquisition records.

### New contract source types

Extend `ResearchDatasetContractSourceType` with:

- `supplement_file`
- `dataset_repository`
- `publisher_table`
- `downloaded_figure`
- `downloaded_pdf`

### New interfaces

Add:

- `ResearchDataSourceCandidate`
- `ResearchAcquiredAsset`
- `ResearchExtractionEvidence`
- `ResearchDatasetValidationArtifact`

Recommended core fields:

- `id`
- `contractLabel`
- `sourceUrl`
- `normalizedSourceUrl`
- `sourceKind`
- `title`
- `doi`
- `arxivId`
- `score`
- `trustTier`
- `downloadStatus`
- `checksum`
- `localPath`
- `lineage`
- `validationStatus`

## New Sidecar Files

For each Data round, persist the following sidecars under the session data directory.

- `source_search_manifest.json`
- `acquisition_manifest.json`
- `structured_asset_manifest.json`
- `figure_digitization_manifest.json`
- `dataset_validation_manifest.json`

These complement the existing:

- `data-input.json`
- `dataset_contracts.json`
- `collection_plan.json`
- `data_manifest.json`
- `canonical/canonical_data_status.json`

## Source Ranking Policy

When multiple sources exist for one contract, prefer them in this order:

1. structured supplement file from the cited source,
2. trusted dataset repository asset,
3. publisher-hosted machine-readable table,
4. semantically strong table extracted from PDF text/layout,
5. vector figure digitization,
6. raster figure digitization.

This ordering should be encoded explicitly, not left to prompt wording alone.

## Recommended External Capabilities

Add controlled network-capable adapters, not free-form browsing.

### Scholarly search adapters

- arXiv API
- INSPIRE literature API
- Crossref works API

### Asset retrieval adapters

- direct PDF fetch
- image fetch
- supplement file fetch
- ZIP fetch with safe extraction

### Structured data loaders

- CSV
- JSON
- XLSX
- TSV

### Figure-specific tools

- vector PDF path extraction
- OCR for raster figures
- axis and legend localization
- optional future integration with specialized digitizers

## Orchestrator Integration Plan

Keep `materializeWorkflowDataArtifact(...)` as the top-level controller, but refactor its responsibilities.

### Before local extraction

Insert:

1. contract sanitization,
2. source discovery,
3. remote acquisition,
4. structured asset extraction.

### During extraction

Run:

1. uploaded-document extraction,
2. downloaded-PDF extraction,
3. downloaded-figure digitization,
4. structured-file parsing.

### After extraction

Run:

1. contract support audit,
2. normalization audit,
3. series mapping,
4. axis calibration,
5. observable isolation,
6. semantic candidate generation,
7. dataset validation,
8. canonical status writeback.

## Program-Stage Consumption Rules

Program and Program Plan must never consume arbitrary downloaded or extracted files directly.

They may consume only:

- validated canonical datasets,
- explicitly marked semantic candidates when the plan says validation-first,
- readiness reports for blocked-data workflows.

This rule should stay enforced by `canonical_data_status.json`.

## Rollout Plan

Implement in four phases.

### Phase 1: Discovery and acquisition

- add `dataSourceSearch.ts`
- add `dataAcquisition.ts`
- persist search and acquisition manifests
- support remote PDF/image/CSV/JSON/XLSX download

### Phase 2: Structured-file priority

- add structured file parsers
- prefer supplement CSV/JSON/XLSX over figure digitization
- attach parsed schema evidence to contracts

### Phase 3: Figure digitization service

- extract current figure logic into `figureDigitizer.ts`
- reuse it for uploaded and downloaded assets
- keep existing semantic candidate pipeline

### Phase 4: Validation and ranking hardening

- add dataset validation service
- enrich provenance confidence and trust tiers
- improve Program gating based on validated readiness

## Immediate Next Implementation

The highest-value next code change is:

1. create `dataSourceSearch.ts`,
2. create `dataAcquisition.ts`,
3. insert them before the current `extract_data.py` launch in `materializeWorkflowDataArtifact(...)`,
4. persist `source_search_manifest.json` and `acquisition_manifest.json`,
5. allow `extract_data.py` to process both uploaded documents and acquired remote assets.

This gives AutoPhysicist a real data acquisition layer without breaking the current local PDF-first pipeline.
