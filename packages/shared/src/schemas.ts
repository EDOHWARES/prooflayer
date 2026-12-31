import { z } from 'zod';

export const SeverityEnum = z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']);
export type Severity = z.infer<typeof SeverityEnum>;

export const ConfidenceEnum = z.enum(['HIGH', 'MEDIUM', 'LOW']);
export type Confidence = z.infer<typeof ConfidenceEnum>;

export const FindingStatusEnum = z.enum([
  'OPEN',
  'IN_PROGRESS',
  'FIXED_PENDING_VERIFICATION',
  'VERIFIED_FIXED',
  'ACCEPTED_RISK',
  'FALSE_POSITIVE',
]);
export type FindingStatus = z.infer<typeof FindingStatusEnum>;

export const FindingClassificationEnum = z.enum([
  'CONFIRMED_VULNERABILITY',
  'POTENTIAL_VULNERABILITY',
  'SUSPICIOUS_PATTERN',
  'SECURITY_RECOMMENDATION',
]);
export type FindingClassification = z.infer<typeof FindingClassificationEnum>;

export const FindingCategoryEnum = z.enum([
  'AUTH_AUTHZ',
  'API_SECURITY',
  'DATABASE_SECURITY',
  'SECRETS_ENV',
  'DEPENDENCIES',
  'INFRA_CONFIG',
  'FRONTEND_SECURITY',
  'LIVE_TLS_TRANSPORT',
  'LIVE_HEADERS_COOKIES',
  'LIVE_EXPOSURE',
  'LIVE_DAST',
]);
export type FindingCategory = z.infer<typeof FindingCategoryEnum>;

export const AssessmentTypeEnum = z.enum([
  'SOURCE_CODE',
  'LIVE_PASSIVE',
  'LIVE_CONTROLLED_DAST',
  'LIVE_AUTHENTICATED',
]);
export type AssessmentType = z.infer<typeof AssessmentTypeEnum>;

export const InputSourceTypeEnum = z.enum(['GITHUB', 'ZIP_UPLOAD', 'CLI', 'LIVE_URL']);
export type InputSourceType = z.infer<typeof InputSourceTypeEnum>;

export const ScanStatusEnum = z.enum([
  'QUEUED',
  'PREPARING',
  'SCANNING',
  'ANALYZING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export type ScanStatus = z.infer<typeof ScanStatusEnum>;

export const ScannerExecutionStatusEnum = z.enum([
  'COMPLETED',
  'FAILED',
  'SKIPPED',
  'UNAVAILABLE',
  'TIMED_OUT',
]);
export type ScannerExecutionStatus = z.infer<typeof ScannerExecutionStatusEnum>;

export const OrgRoleEnum = z.enum(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']);
export type OrgRole = z.infer<typeof OrgRoleEnum>;

export const VerificationMethodEnum = z.enum(['DNS_TXT', 'WELL_KNOWN_FILE', 'META_TAG']);
export type VerificationMethod = z.infer<typeof VerificationMethodEnum>;

// Auth & Account Schemas
export const RegisterSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(10).max(128),
  name: z.string().min(2).max(100),
  organizationName: z.string().min(2).max(100).optional(),
});

export const LoginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

export const PasswordResetRequestSchema = z.object({
  email: z.string().email().max(254),
});

export const PasswordResetConfirmSchema = z.object({
  token: z.string().min(16).max(256),
  newPassword: z.string().min(10).max(128),
});

// Project Schemas
export const CreateProjectSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(1000).optional(),
  repositoryUrl: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://github.com/'), 'Must be an HTTPS GitHub repository URL')
    .optional()
    .or(z.literal('')),
  defaultBranch: z.string().min(1).max(100).default('main'),
  liveUrl: z.string().url().optional().or(z.literal('')),
  retentionDays: z.number().int().min(1).max(365).default(30),
});

export const UpdateProjectSchema = CreateProjectSchema.partial();

// Scan Submission Schemas
export const TriggerSourceScanSchema = z.object({
  projectId: z.string().min(1),
  sourceType: z.enum(['GITHUB', 'ZIP_UPLOAD', 'CLI']),
  repositoryUrl: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://github.com/'), 'Must be an HTTPS GitHub repository URL')
    .optional(),
  branch: z.string().min(1).max(100).optional(),
  commitSha: z.string().max(64).optional(),
  installationId: z.string().min(1).max(64).optional(),
  artifactKey: z.string().min(1).max(512).optional(),
  enableAiEnrichment: z.boolean().default(true),
  scanners: z
    .array(z.enum(['prooflayer-static', 'semgrep', 'gitleaks', 'osv-scanner', 'trivy']))
    .optional(),
});

export const TriggerLiveScanSchema = z.object({
  projectId: z.string().min(1),
  targetId: z.string().min(1),
  assessmentType: z.enum(['LIVE_PASSIVE', 'LIVE_CONTROLLED_DAST', 'LIVE_AUTHENTICATED']),
  enableAiEnrichment: z.boolean().default(true),
  maxPages: z.number().int().min(1).max(100).default(25),
});

export const CreateLiveTargetSchema = z.object({
  projectId: z.string().min(1),
  url: z.string().url(),
  label: z.string().min(1).max(100).optional(),
  verificationMethod: VerificationMethodEnum.default('WELL_KNOWN_FILE'),
  allowedPaths: z.array(z.string().max(255)).default(['/']),
  excludedPaths: z.array(z.string().max(255)).default([]),
  requestsPerSecond: z.number().int().min(1).max(10).default(3),
});

export const GrantAuthorizationSchema = z.object({
  assessmentLevel: z.enum(['LIVE_PASSIVE', 'LIVE_CONTROLLED_DAST', 'LIVE_AUTHENTICATED']),
  scopeNotes: z.string().min(10).max(2000),
  expiresInDays: z.number().int().min(1).max(90).default(30),
  confirmedOwnership: z.literal(true),
});

export const UpdateFindingStatusSchema = z.object({
  status: FindingStatusEnum,
  note: z.string().max(1000).optional(),
});

export const CreateApiKeySchema = z.object({
  name: z.string().min(2).max(80),
  scopes: z.array(z.string()).default(['scans:write', 'findings:read', 'projects:read']),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export const InviteMemberSchema = z.object({
  email: z.string().email(),
  role: OrgRoleEnum.default('MEMBER'),
});

