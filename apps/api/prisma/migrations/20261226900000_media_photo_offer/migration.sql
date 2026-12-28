-- CreateEnum
CREATE TYPE "MediaPhotoPackageStatus" AS ENUM ('OFFERED', 'RELEASED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "MediaPhotoReleaseReason" AS ENUM ('PAID', 'FREE_ALBUM', 'COURTESY');

-- CreateEnum
CREATE TYPE "MediaPhotoOrderStatus" AS ENUM ('PENDING', 'CONFIRMED', 'EXPIRED', 'CANCELED');

-- AlterTable
ALTER TABLE "media_albums" ADD COLUMN     "free_release" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "media_album_photos" ADD COLUMN     "removal_note" VARCHAR(255),
ADD COLUMN     "removal_requested_at" TIMESTAMP(3),
ADD COLUMN     "removal_requested_by_id" UUID;

-- AlterTable
ALTER TABLE "media_photo_settings" ADD COLUMN     "contribution_text" VARCHAR(120),
ADD COLUMN     "last_days_notice" INTEGER NOT NULL DEFAULT 7;

-- CreateTable
CREATE TABLE "media_photo_packages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "album_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "status" "MediaPhotoPackageStatus" NOT NULL DEFAULT 'OFFERED',
    "release_reason" "MediaPhotoReleaseReason",
    "released_at" TIMESTAMP(3),
    "released_by_id" UUID,
    "released_by_name" VARCHAR(255),
    "release_note" VARCHAR(255),
    "notice_sent_at" TIMESTAMP(3),
    "last_days_notice_at" TIMESTAMP(3),
    "first_viewed_at" TIMESTAMP(3),
    "download_until" TIMESTAMP(3),
    "zip_key" VARCHAR(512),
    "zip_built_at" TIMESTAMP(3),
    "downloads" INTEGER NOT NULL DEFAULT 0,
    "last_download_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_photo_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_photo_package_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "album_photo_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_photo_package_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_photo_orders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "status" "MediaPhotoOrderStatus" NOT NULL DEFAULT 'PENDING',
    "idempotency_key" VARCHAR(128) NOT NULL,
    "payer_profile_id" UUID,
    "transaction_id" UUID,
    "asaas_payment_id" VARCHAR(64),
    "pix_payload" TEXT,
    "pix_expires_at" TIMESTAMP(3),
    "invoice_url" VARCHAR(512),
    "confirmed_at" TIMESTAMP(3),
    "canceled_at" TIMESTAMP(3),
    "duplicate" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_photo_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_photo_packages_tenant_id_status_idx" ON "media_photo_packages"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "media_photo_packages_member_id_idx" ON "media_photo_packages"("member_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_photo_packages_album_id_member_id_key" ON "media_photo_packages"("album_id", "member_id");

-- CreateIndex
CREATE INDEX "media_photo_package_items_tenant_id_idx" ON "media_photo_package_items"("tenant_id");

-- CreateIndex
CREATE INDEX "media_photo_package_items_album_photo_id_idx" ON "media_photo_package_items"("album_photo_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_photo_package_items_package_id_album_photo_id_key" ON "media_photo_package_items"("package_id", "album_photo_id");

-- CreateIndex
CREATE INDEX "media_photo_orders_asaas_payment_id_idx" ON "media_photo_orders"("asaas_payment_id");

-- CreateIndex
CREATE INDEX "media_photo_orders_package_id_status_idx" ON "media_photo_orders"("package_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "media_photo_orders_tenant_id_idempotency_key_key" ON "media_photo_orders"("tenant_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "media_photo_packages" ADD CONSTRAINT "media_photo_packages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_photo_packages" ADD CONSTRAINT "media_photo_packages_album_id_fkey" FOREIGN KEY ("album_id") REFERENCES "media_albums"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_photo_packages" ADD CONSTRAINT "media_photo_packages_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_photo_package_items" ADD CONSTRAINT "media_photo_package_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_photo_package_items" ADD CONSTRAINT "media_photo_package_items_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "media_photo_packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_photo_package_items" ADD CONSTRAINT "media_photo_package_items_album_photo_id_fkey" FOREIGN KEY ("album_photo_id") REFERENCES "media_album_photos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_photo_orders" ADD CONSTRAINT "media_photo_orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_photo_orders" ADD CONSTRAINT "media_photo_orders_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "media_photo_packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Daqui em diante o álbum encerra sozinho no prazo, e as fotos que não são destaque são apagadas.
-- Quem já estava com o prazo vencido, ou quase, ganha uma semana e volta a receber o aviso.
UPDATE "media_albums"
SET "closes_at" = now() AT TIME ZONE 'UTC' + INTERVAL '7 days', "close_notice_at" = NULL
WHERE "status" = 'READY' AND "closes_at" < now() AT TIME ZONE 'UTC' + INTERVAL '7 days';
