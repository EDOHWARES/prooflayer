-- AlterTable
ALTER TABLE "GitHubInstallation" ADD COLUMN     "lastSyncedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Scan" ADD COLUMN     "repositoryOwner" TEXT,
ADD COLUMN     "repositoryName" TEXT;
