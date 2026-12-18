// Shapes of the portal server's JSON (server.js). Optional fields are the ones the server omits in some modes.

export interface Meta {
  jenkinsUrl: string;
  user: { id: string; fullName?: string } | null;
  buildProjects: string[];
  envs: string[];
  missingParams: string[];
  snapshotFormat: string;
  releaseFormat?: string;
  restart: { jobName: string; apps: string[]; envs: string[] } | null;
  appGroups: Record<string, string[]>;
  buildOnlyProjects?: string[];
  selfDeployProjects?: Record<string, string>;
}

export interface BuildRef {
  number: number;
  result?: string | null;
  timestamp: number;
  release?: boolean;
}

export interface Branch {
  name: string;
  lastBuild?: BuildRef | null;
  lastSuccessfulBuild?: BuildRef | null;
  nextBuildNumber: number;
}

export interface ParamDef {
  name: string;
  type: string;
  default?: unknown;
  choices?: string[] | null;
  description?: string;
}

export type ParamValues = Record<string, boolean | string>;

export interface Stage {
  status: 'queued' | 'running' | 'success' | 'failed' | 'aborted' | string;
  url?: string;
  number?: number;
  why?: string;
  result?: string;
  startedAt?: number;
  duration?: number;
  estimatedDuration?: number;
}

export type RunStatus = 'pending' | 'running' | 'success' | 'failed' | 'interrupted' | 'aborted';

export interface Run {
  id: string;
  status: RunStatus;
  createdAt: number;
  finishedAt?: number;
  error?: string;
  buildProject: string;
  deployProjectName?: string;
  branch?: string;
  env?: string;
  snapshot?: string;
  buildOnly?: boolean;
  restart?: boolean;
  lockAction?: 'lock' | 'unlock';
  branchCreate?: unknown;
  latestFromBranch?: boolean;
  reusedSnapshot?: boolean;
  sourceBuildNumber?: number;
  selfDeploy?: boolean;
  rolloutId?: string;
  abortRequested?: boolean;
  waitingForDeploy?: boolean;
  buildParams?: Record<string, unknown>;
  build?: Stage | null;
  deploy?: Stage | null;
  log: { time: number; message: string }[];
}

export type RolloutMode = 'latest' | 'build' | 'buildonly' | 'copy' | 'lock' | 'unlock' | 'branchcreate';

export interface Rollout {
  id: string;
  mode: RolloutMode;
  branch: string;
  env?: string | null;
  parentBranch?: string;
  newVersion?: string;
  createdAt: number;
  finishedAt?: number;
  runIds: string[];
}

export interface ReleaseBranch {
  name: string;
  apps: number;
  pinned?: boolean;
}

export interface ReleaseApp {
  project: string;
  error?: string;
  lastBuild?: BuildRef | null;
  lastSuccessfulBuild?: BuildRef | null;
  nextBuildNumber: number;
}

export interface ScanBranchesResult {
  branches: Branch[];
  added: string[];
  removed: string[];
  timedOut?: boolean;
}

export interface ScanGroupResult {
  added: Record<string, string[]>;
  scanned: number;
  timedOut: number;
  failed: { project: string }[];
}

export interface BranchCreateConfig {
  jobName: string;
  params: { newBranch: string; parentBranch: string; newVersion: string; repos: string };
  groups: { name: string; repos: string[] }[];
}

export interface HealthApp {
  app: string;
  contextPath: string | null;
}

export interface HealthConfig {
  envs: string[];
  urlTemplate: string;
  defaultDomain: string;
  envDomains: Record<string, string>;
  envHosts: Record<string, string>;
  defaultTenant: string;
  concurrency: number;
  groups: { name: string; apps: HealthApp[] }[];
}

export interface DeployedVersion { link?: string; deployment: string; image: string; tag: string; ready: number; replicas: number }

export interface DeployedVersions { env: string; versions: Record<string, DeployedVersion | null> }

export interface HealthResult {
  app: string;
  ok: boolean;
  status?: number | null;
  ms?: number | null;
  error?: string | null;
  pending?: boolean;
}
