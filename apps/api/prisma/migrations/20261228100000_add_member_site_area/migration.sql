-- Área do membro no site: pedidos de ligação de conta e de correção de dados.

-- Uma conta do site só pode estar em uma ficha por igreja. Se houver repetição, a equipe resolve antes:
-- a migration não apaga ligação sozinha.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "members" WHERE "legacy_user_id" IS NOT NULL
    GROUP BY "tenant_id", "legacy_user_id" HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Há conta do site ligada a mais de uma ficha (members.legacy_user_id). Desligue as repetidas antes de aplicar esta migration.';
  END IF;
END $$;

-- CreateEnum
CREATE TYPE "MemberSiteRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELED');

-- AlterTable
ALTER TABLE "members" ADD COLUMN "site_linked_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "member_site_link_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_user_id" UUID NOT NULL,
    "account_email" VARCHAR(255),
    "declared_name" VARCHAR(255),
    "declared_cpf" CHAR(11),
    "declared_birth" DATE,
    "cpf_hash" CHAR(64) NOT NULL,
    "too_many_attempts" BOOLEAN NOT NULL DEFAULT false,
    "status" "MemberSiteRequestStatus" NOT NULL DEFAULT 'PENDING',
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "member_id" UUID,
    "verified_by" VARCHAR(16),
    "decision_note" VARCHAR(255),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_site_link_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_change_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "field" VARCHAR(32) NOT NULL,
    "previous_value" VARCHAR(255),
    "requested_value" VARCHAR(255),
    "status" "MemberSiteRequestStatus" NOT NULL DEFAULT 'PENDING',
    "message" VARCHAR(255),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "member_site_link_requests_tenant_id_status_created_at_idx" ON "member_site_link_requests"("tenant_id", "status", "created_at");
CREATE INDEX "member_site_link_requests_tenant_id_site_user_id_created_at_idx" ON "member_site_link_requests"("tenant_id", "site_user_id", "created_at");
CREATE INDEX "member_site_link_requests_tenant_id_cpf_hash_created_at_idx" ON "member_site_link_requests"("tenant_id", "cpf_hash", "created_at");
CREATE INDEX "member_change_requests_tenant_id_status_created_at_idx" ON "member_change_requests"("tenant_id", "status", "created_at");
CREATE INDEX "member_change_requests_member_id_idx" ON "member_change_requests"("member_id");

-- Índices únicos parciais (o Prisma não os descreve no schema)
CREATE UNIQUE INDEX "members_tenant_id_legacy_user_id_key" ON "members"("tenant_id", "legacy_user_id") WHERE "legacy_user_id" IS NOT NULL;
CREATE UNIQUE INDEX "member_site_link_requests_pending_key" ON "member_site_link_requests"("tenant_id", "site_user_id") WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX "member_change_requests_pending_key" ON "member_change_requests"("member_id", "field") WHERE "status" = 'PENDING';

-- AddForeignKey
ALTER TABLE "member_site_link_requests" ADD CONSTRAINT "member_site_link_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "member_change_requests" ADD CONSTRAINT "member_change_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "member_change_requests" ADD CONSTRAINT "member_change_requests_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
