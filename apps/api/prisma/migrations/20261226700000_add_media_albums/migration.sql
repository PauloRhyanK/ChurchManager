-- CreateEnum
CREATE TYPE "MediaAlbumStatus" AS ENUM ('OPEN', 'CURATION', 'READY', 'PUBLISHED', 'CLOSED');

-- CreateEnum
CREATE TYPE "MediaAlbumExclusion" AS ENUM ('QUALITY', 'DUPLICATE', 'MINOR', 'SENSITIVE', 'OTHER');

-- CreateTable
CREATE TABLE "media_albums" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "date" DATE NOT NULL,
    "worship_service_id" UUID,
    "event_id" UUID,
    "status" "MediaAlbumStatus" NOT NULL DEFAULT 'OPEN',
    "collection_id" UUID,
    "cover_photo_id" UUID,
    "uploads_closed_at" TIMESTAMP(3),
    "ready_at" TIMESTAMP(3),
    "closes_at" TIMESTAMP(3),
    "close_notice_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "close_stats" JSONB,
    "created_by_id" UUID,
    "created_by_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_albums_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_album_photos" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "album_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "highlight" BOOLEAN NOT NULL DEFAULT false,
    "excluded" BOOLEAN NOT NULL DEFAULT false,
    "exclude_reason" "MediaAlbumExclusion",
    "curated_by_id" UUID,
    "curated_by_name" VARCHAR(255),
    "curated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_album_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_photo_settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "watermark_text" VARCHAR(60),
    "watermark_asset_id" UUID,
    "watermark_opacity" INTEGER NOT NULL DEFAULT 30,
    "offer_days" INTEGER NOT NULL DEFAULT 60,
    "notify_emails" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_photo_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_albums_tenant_id_date_idx" ON "media_albums"("tenant_id", "date");

-- CreateIndex
CREATE INDEX "media_albums_tenant_id_status_idx" ON "media_albums"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "media_albums_tenant_id_worship_service_id_key" ON "media_albums"("tenant_id", "worship_service_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_album_photos_asset_id_key" ON "media_album_photos"("asset_id");

-- CreateIndex
CREATE INDEX "media_album_photos_tenant_id_idx" ON "media_album_photos"("tenant_id");

-- CreateIndex
CREATE INDEX "media_album_photos_album_id_excluded_idx" ON "media_album_photos"("album_id", "excluded");

-- CreateIndex
CREATE INDEX "media_album_photos_album_id_highlight_idx" ON "media_album_photos"("album_id", "highlight");

-- CreateIndex
CREATE UNIQUE INDEX "media_photo_settings_tenant_id_key" ON "media_photo_settings"("tenant_id");

-- AddForeignKey
ALTER TABLE "media_albums" ADD CONSTRAINT "media_albums_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_album_photos" ADD CONSTRAINT "media_album_photos_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_album_photos" ADD CONSTRAINT "media_album_photos_album_id_fkey" FOREIGN KEY ("album_id") REFERENCES "media_albums"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_album_photos" ADD CONSTRAINT "media_album_photos_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_photo_settings" ADD CONSTRAINT "media_photo_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

