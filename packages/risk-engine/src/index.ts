import { AssessmentType, Confidence, FindingStatus, Severity } from '@prooflayer/shared';

export interface RiskIssueInput {
  severity: Severity;
  confidence: Confidence;
  status: FindingStatus;
}

export interface PostureScoreBreakdown {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  activeIssueCounts: Record<Severity, number>;
  resolvedOrExcludedCounts: {
    verifiedFixed: number;
    acceptedRisk: number;
    falsePositive: number;
  };
  penalties: Record<Severity, number>;
  totalPenalty: number;
  coverageDisclosure: string;
  methodology: string[];
}

const BASE_WEIGHT: Record<Severity, number> = {
  CRITICAL: 22,
  HIGH: 11,
  MEDIUM: 5,
  LOW: 2,
  INFO: 0.5,
};

const MAX_TIER_PENALTY: Record<Severity, number> = {
  CRITICAL: 60,
  HIGH: 35,
  MEDIUM: 20,
  LOW: 10,
  INFO: 4,
};

const CONFIDENCE_MULTIPLIER: Record<Confidence, number> = {
  HIGH: 1.0,
  MEDIUM: 0.8,
  LOW: 0.55,
};

const ACTIVE_STATUSES = new Set<FindingStatus>([
  'OPEN',
  'IN_PROGRESS',
  'FIXED_PENDING_VERIFICATION',
]);

export function calculateSecurityPosture(
  issues: RiskIssueInput[],
  assessmentType: AssessmentType = 'SOURCE_CODE',
): PostureScoreBreakdown {
  const activeIssueCounts: Record<Severity, number> = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
    INFO: 0,
  };

  const resolvedOrExcludedCounts = {
    verifiedFixed: 0,
    acceptedRisk: 0,
    falsePositive: 0,
  };

  const rawPenalty: Record<Severity, number> = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
    INFO: 0,
  };

  for (const issue of issues) {
    if (issue.status === 'VERIFIED_FIXED') {
      resolvedOrExcludedCounts.verifiedFixed += 1;
      continue;
    }
    if (issue.status === 'ACCEPTED_RISK') {
      resolvedOrExcludedCounts.acceptedRisk += 1;
      continue;
    }
    if (issue.status === 'FALSE_POSITIVE') {
      resolvedOrExcludedCounts.falsePositive += 1;
      continue;
    }
    if (!ACTIVE_STATUSES.has(issue.status)) {
      continue;
    }

    activeIssueCounts[issue.severity] += 1;
    // Diminishing weight after first issue in tier so high volume scales smoothly
    const n = activeIssueCounts[issue.severity];
    const diminishingFactor = 1 / Math.sqrt(n);
    rawPenalty[issue.severity] +=
      BASE_WEIGHT[issue.severity] * CONFIDENCE_MULTIPLIER[issue.confidence] * diminishingFactor;
  }

  const penalties: Record<Severity, number> = {
    CRITICAL: Math.min(MAX_TIER_PENALTY.CRITICAL, Math.round(rawPenalty.CRITICAL * 10) / 10),
    HIGH: Math.min(MAX_TIER_PENALTY.HIGH, Math.round(rawPenalty.HIGH * 10) / 10),
    MEDIUM: Math.min(MAX_TIER_PENALTY.MEDIUM, Math.round(rawPenalty.MEDIUM * 10) / 10),
    LOW: Math.min(MAX_TIER_PENALTY.LOW, Math.round(rawPenalty.LOW * 10) / 10),
    INFO: Math.min(MAX_TIER_PENALTY.INFO, Math.round(rawPenalty.INFO * 10) / 10),
  };

  const totalPenalty = Math.min(
    100,
    Math.round(
      (penalties.CRITICAL + penalties.HIGH + penalties.MEDIUM + penalties.LOW + penalties.INFO) * 10,
    ) / 10,
  );

  const score = Math.max(0, Math.round(100 - totalPenalty));

  let grade: PostureScoreBreakdown['grade'] = 'F';
  if (score >= 90) grade = 'A';
  else if (score >= 80) grade = 'B';
  else if (score >= 65) grade = 'C';
  else if (score >= 50) grade = 'D';

  const coverageDisclosure =
    assessmentType === 'SOURCE_CODE'
      ? 'Score reflects static source, dependency, secret, and configuration checks executed in this scan. Runtime infrastructure and unauthenticated external surfaces require a live assessment.'
      : 'Score reflects external live assessment surface only. It cannot infer internal source-code flaws or prove inaccessible authorization logic is secure.';

  return {
    score,
    grade,
    activeIssueCounts,
    resolvedOrExcludedCounts,
    penalties,
    totalPenalty,
    coverageDisclosure,
    methodology: [
      'Starts at 100 baseline points for active scope.',
      'Only active issues (Open, In Progress, Fixed Pending Verification) deduct points.',
      'Severity base weights: Critical=22, High=11, Medium=5, Low=2, Info=0.5 scaled by confidence (High=1.0, Medium=0.8, Low=0.55) and 1/sqrt(n) diminishing factor with per-tier caps.',
      'Verified Fixed, Accepted Risk, and False Positive findings do not deduct from active posture.',
    ],
  };
}

