export enum SyncStrategy {
  REBASE = "rebase",
  MERGE = "merge",
  NONE = "none",
}

export enum ConflictResolution {
  MANUAL = "manual",
  AI_DELEGATE = "ai-delegate",
  IGNORE = "ignore",
}

export enum MonitorState {
  IDLE = "idle",
  MONITORING = "monitoring",
  SYNCING = "syncing",
  CONFLICT = "conflict",
}

export interface DivergenceInfo {
  behindCount: number;
  aheadCount: number;
  commonFiles: string[];
  diffStat: string;
  rawDiff: string;
}

export interface AnalysisResult {
  strategy: SyncStrategy;
  reasoning: string;
  riskLevel: "low" | "medium" | "high";
  conflictLikelihood: number;
}

export interface MonitorConfig {
  repoPath: string;
  remoteName: string;
  baseBranch: string;
  intervalMs: number;
  ollamaUrl: string;
  ollamaModel: string;
}

export interface SyncState {
  status: MonitorState;
  config: MonitorConfig | null;
  currentBranch: string | null;
  lastCheck: Date | null;
  lastDivergence: DivergenceInfo | null;
  lastAnalysis: AnalysisResult | null;
}

export interface SyncResult {
  success: boolean;
  strategy: SyncStrategy;
  hasConflicts: boolean;
  message: string;
}
