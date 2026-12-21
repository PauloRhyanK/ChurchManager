-- Células 2: contato público do líder, rodízio de papéis e configurações da oferta.
ALTER TABLE "cells" ADD COLUMN "public_leader_contact" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "cells" ADD COLUMN "roles_rotate" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "cell_settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "offering_account_id" UUID,
    "offering_category_id" UUID,
    "offering_cost_center_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "cell_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cell_settings_tenant_id_key" ON "cell_settings"("tenant_id");

ALTER TABLE "cell_settings" ADD CONSTRAINT "cell_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
