import { Module } from '@nestjs/common';
import { AuditService } from './common/audit.service.js';
import { AuthGuard, RolesGuard } from './common/auth.guard.js';
import { GitHubInstallationService } from './common/github-installation.service.js';
import { QueueService } from './common/queue.service.js';
import { StorageService } from './common/storage.service.js';
import { ApiKeysController } from './modules/api-keys/api-keys.controller.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { FindingsController } from './modules/findings/findings.controller.js';
import { GitHubController } from './modules/github/github.controller.js';
import { HealthController } from './modules/health/health.controller.js';
import { LiveTargetsController } from './modules/live-targets/live-targets.controller.js';
import { OrganizationsController } from './modules/organizations/organizations.controller.js';
import { ProjectsController } from './modules/projects/projects.controller.js';
import { ScansController } from './modules/scans/scans.controller.js';
import { UploadsController } from './modules/uploads/uploads.controller.js';

@Module({
  controllers: [
    HealthController,
    AuthController,
    OrganizationsController,
    ApiKeysController,
    ProjectsController,
    UploadsController,
    LiveTargetsController,
    ScansController,
    FindingsController,
    GitHubController,
  ],
  providers: [AuditService, StorageService, QueueService, GitHubInstallationService, AuthGuard, RolesGuard],
})
export class AppModule {}

