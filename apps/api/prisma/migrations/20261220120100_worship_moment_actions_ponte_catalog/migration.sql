-- AlterTable
-- Culto montado: as ações de cada momento (docs/api/ponte-acoes.md). Nulo = não montado.
ALTER TABLE "worship_service_moments" ADD COLUMN     "actions" JSONB,
ADD COLUMN     "actions_updated_at" TIMESTAMP(3),
ADD COLUMN     "actions_source" VARCHAR(16);

-- CreateTable
CREATE TABLE "worship_ponte_catalogs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "data" JSONB NOT NULL,
    "version" VARCHAR(12) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "worship_ponte_catalogs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "worship_ponte_catalogs_tenant_id_key" ON "worship_ponte_catalogs"("tenant_id");

-- AddForeignKey
ALTER TABLE "worship_ponte_catalogs" ADD CONSTRAINT "worship_ponte_catalogs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
