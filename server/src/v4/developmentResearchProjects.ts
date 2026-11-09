/** Developer-only metadata adapter. Scientific, transport, evidence and execution identities never change. */
import { createHash } from "node:crypto";
import path from "node:path";
import { V4WorkspaceProjects, type V4WorkspaceProject } from "./workspaceProjects.js";
import type { SourcePackageInput } from "./sourcePackage.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

export function developmentResearchPaths(outputRoot: string, caseId: string) {
  if (!path.isAbsolute(outputRoot) || path.basename(outputRoot) !== "development-source-probes"
    || outputRoot.split(/[\\/]/).some(part => part.toLowerCase() === "app-data") || !/^[a-f0-9]{64}$/.test(caseId))
    throw new Error("Development research requires its dedicated development-source-probes output root and exact case identity.");
  const root = path.join(path.resolve(outputRoot), "research-cases", caseId);
  return { root, sessions: path.join(root, "sessions"), blobs: path.join(root, "science-blobs"),
    projects: path.join(root, "workspace-projects"), metadata: path.join(root, "workspace-metadata"),
    transport: path.join(root, "automatic-provider"), workspace: path.join(root, "workspace"),
    manifest: path.join(root, "manifest.json"), ready: path.join(root, "source-ready.json") };
}

/** Only the top-level project catalogue id uses a private UUID. Blob namespaces,
 * nested retrieval proofs and the scientific session continue to use the real
 * v4-devprobe id. Composition avoids super.update() dynamically calling an id
 * translating read() a second time. No production route instantiates this class. */
export class DevelopmentResearchProjects extends V4WorkspaceProjects {
  readonly sessionId: string;
  readonly metadataId: string;
  readonly paths: ReturnType<typeof developmentResearchPaths>;
  private readonly catalogue: V4WorkspaceProjects;

  constructor(outputRoot: string, options: { caseId: string; sessionId: string }) {
    const paths = developmentResearchPaths(outputRoot, options.caseId);
    if (!/^v4-devprobe-[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(options.sessionId))
      throw new Error("Development project metadata requires one exact existing probe session identity.");
    super(paths.projects);
    this.paths = paths; this.sessionId = options.sessionId;
    const id = sha(JSON.stringify(["v4-development-project-catalogue-v1", options.caseId, options.sessionId]));
    this.metadataId = `v4-${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20, 32)}`;
    this.catalogue = new V4WorkspaceProjects(paths.projects);
  }

  private requireId(id: string): void {
    if (id !== this.sessionId) throw new Error("This development catalogue cannot access another scientific or formal project identity.");
  }
  private requireWorkspace(workspacePath: string): void {
    if (!path.isAbsolute(workspacePath) || path.resolve(workspacePath) !== this.paths.workspace)
      throw new Error("Development project work must remain in this exact isolated case workspace.");
  }
  private expose(project: V4WorkspaceProject): V4WorkspaceProject {
    if (project.id !== this.metadataId) throw new Error("Development project catalogue identity changed.");
    this.requireWorkspace(project.workspacePath);
    if (project.sourceInput !== null || project.acquisitionReceipt !== null || project.preparedSeed !== undefined || project.sourceFiles.length)
      throw new Error("Development sources come only from the frozen scientific seed, never a second editable draft source.");
    return { ...structuredClone(project), id: this.sessionId };
  }
  override async read(id: string): Promise<V4WorkspaceProject | null> {
    this.requireId(id);
    const project = await this.catalogue.read(this.metadataId);
    return project ? this.expose(project) : null;
  }
  override async list(): Promise<V4WorkspaceProject[]> {
    return (await this.catalogue.list()).map(project => this.expose(project));
  }
  override async create(workspacePath: string, existingId?: string): Promise<V4WorkspaceProject> {
    if (existingId === undefined) throw new Error("A development adapter cannot create another research identity.");
    this.requireId(existingId); this.requireWorkspace(workspacePath);
    const existing = await this.read(existingId);
    if (existing) return existing;
    try { return this.expose(await this.catalogue.create(workspacePath, this.metadataId)); }
    catch (error) { const raced = await this.read(existingId); if (raced) return raced; throw error; }
  }
  override async update(id: string, expectedRevision: number, edit: (project: V4WorkspaceProject) => void): Promise<V4WorkspaceProject> {
    this.requireId(id);
    const result = await this.catalogue.update(this.metadataId, expectedRevision, stored => {
      const development = this.expose(stored);
      edit(development);
      this.requireId(development.id);
      const persisted = { ...development, id: this.metadataId };
      this.expose(persisted); // Check source and workspace boundaries before the underlying CAS publication.
      Object.assign(stored, persisted);
    });
    return this.expose(result);
  }
  override async source(project: V4WorkspaceProject): Promise<SourcePackageInput> {
    this.requireId(project.id);
    throw new Error("An accepted development source is read from its immutable scientific seed, not a draft source accessor.");
  }
  override async saveSource(project: V4WorkspaceProject, input: SourcePackageInput, acquisitionReceipt?: unknown): Promise<V4WorkspaceProject> {
    this.requireId(project.id); void input; void acquisitionReceipt;
    throw new Error("Development source replacement is forbidden after the exact Source checkpoint was selected.");
  }
  override async createLinked(source: V4WorkspaceProject, id: string): Promise<V4WorkspaceProject> {
    void source; void id;
    throw new Error("Development project metadata cannot create a formal or linked research task.");
  }
}
