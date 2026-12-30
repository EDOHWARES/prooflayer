import { NormalizedFinding } from '@prooflayer/findings';
import { AssessmentType, ScannerExecutionStatus } from '@prooflayer/shared';

export interface SourceScannerContext {
  sourceDir: string;
  timeoutMs?: number;
  executionMode?: 'local' | 'docker';
  dockerImage?: string;
}

export interface LiveScannerContext {
  targetUrl: string;
  assessmentType: AssessmentType;
  allowedPaths: string[];
  excludedPaths: string[];
  maxPages: number;
  requestsPerSecond: number;
  timeoutMs?: number;
  zapApiUrl?: string;
  zapApiKey?: string;
}

export interface ScannerRunResult {
  scannerName: string;
  scannerVersion: string | null;
  status: ScannerExecutionStatus;
  durationMs: number;
  diagnostic?: string;
  findings: NormalizedFinding[];
  metadata?: {
    pagesDiscovered?: number;
    endpointsTested?: number;
    discoveredEndpoints?: string[];
  };
}

