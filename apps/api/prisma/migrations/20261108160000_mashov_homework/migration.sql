-- AlterTable
ALTER TABLE "ChoreDefinition" ADD COLUMN     "description" TEXT,
ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "source" TEXT;

-- CreateTable
CREATE TABLE "MashovIntegration" (
    "tenantId" TEXT NOT NULL,
    "semel" TEXT NOT NULL,
    "year" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordEnc" TEXT NOT NULL,
    "sessionEnc" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "dueTime" TEXT NOT NULL DEFAULT '08:00',
    "hasReward" BOOLEAN NOT NULL DEFAULT false,
    "rewardAmount" DECIMAL(65,30),
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastError" TEXT,
    "lastImported" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MashovIntegration_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "MashovStudentLink" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "studentGuid" TEXT NOT NULL,
    "displayName" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "MashovStudentLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MashovStudentLink_tenantId_idx" ON "MashovStudentLink"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "MashovStudentLink_tenantId_studentGuid_key" ON "MashovStudentLink"("tenantId", "studentGuid");

-- CreateIndex
CREATE UNIQUE INDEX "ChoreDefinition_tenantId_source_externalId_key" ON "ChoreDefinition"("tenantId", "source", "externalId");

-- AddForeignKey
ALTER TABLE "MashovIntegration" ADD CONSTRAINT "MashovIntegration_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MashovStudentLink" ADD CONSTRAINT "MashovStudentLink_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MashovStudentLink" ADD CONSTRAINT "MashovStudentLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

