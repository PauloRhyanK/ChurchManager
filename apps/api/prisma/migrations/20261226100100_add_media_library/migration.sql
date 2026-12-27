-- CreateEnum
CREATE TYPE "MediaAssetKind" AS ENUM ('PHOTO', 'VIDEO', 'ARTWORK', 'BRAND', 'DOCUMENT', 'AUDIO');

-- CreateEnum
CREATE TYPE "MediaAssetStatus" AS ENUM ('UPLOADING', 'PROCESSING', 'IN_REVIEW', 'ACTIVE', 'REJECTED', 'FAILED');

-- CreateEnum
CREATE TYPE "MediaAssetUsage" AS ENUM ('PUBLISHABLE', 'INTERNAL', 'RESTRICTED');

-- CreateEnum
CREATE TYPE "MediaAssetSource" AS ENUM ('TEAM', 'UPLOAD_LINK', 'REQUEST', 'TASK', 'ALBUM');

-- CreateEnum
CREATE TYPE "MediaCollectionType" AS ENUM ('MANUAL', 'BRAND', 'TASK', 'ALBUM');

-- CreateEnum
CREATE TYPE "MediaJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" "MediaAssetKind" NOT NULL,
    "status" "MediaAssetStatus" NOT NULL DEFAULT 'UPLOADING',
    "usage" "MediaAssetUsage" NOT NULL DEFAULT 'INTERNAL',
    "source" "MediaAssetSource" NOT NULL,
    "in_library" BOOLEAN NOT NULL DEFAULT true,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "original_name" VARCHAR(255) NOT NULL,
    "content_type" VARCHAR(127) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "thumb_key" VARCHAR(512),
    "web_key" VARCHAR(512),
    "watermark_key" VARCHAR(512),
    "etag" VARCHAR(64),
    "width" INTEGER,
    "height" INTEGER,
    "duration_seconds" INTEGER,
    "captured_at" TIMESTAMP(3),
    "camera_model" VARCHAR(120),
    "collection_id" UUID,
    "ministry_id" UUID,
    "event_id" UUID,
    "worship_service_id" UUID,
    "credit_name" VARCHAR(255),
    "credit_contact" VARCHAR(255),
    "upload_link_id" UUID,
    "upload_batch_id" VARCHAR(64),
    "uploaded_by_id" UUID,
    "uploaded_by_name" VARCHAR(255),
    "multipart_upload_id" VARCHAR(255),
    "processing_error" VARCHAR(255),
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMP(3),
    "reject_reason" VARCHAR(255),
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_collections" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "parent_id" UUID,
    "type" "MediaCollectionType" NOT NULL DEFAULT 'MANUAL',
    "name" VARCHAR(120) NOT NULL,
    "ref_id" UUID,
    "cover_asset_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_tags" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_asset_tags" (
    "asset_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,

    CONSTRAINT "media_asset_tags_pkey" PRIMARY KEY ("asset_id","tag_id")
);

-- CreateTable
CREATE TABLE "media_upload_links" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "collection_id" UUID NOT NULL,
    "token" VARCHAR(64) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "message" TEXT,
    "consent_text" TEXT NOT NULL,
    "accept_video" BOOLEAN NOT NULL DEFAULT true,
    "max_files_per_sender" INTEGER NOT NULL DEFAULT 200,
    "notify_emails" TEXT[],
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_upload_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_upload_batches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "upload_link_id" UUID NOT NULL,
    "sender_name" VARCHAR(255) NOT NULL,
    "sender_contact" VARCHAR(255),
    "consent_text" TEXT NOT NULL,
    "consent_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),
    "notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_upload_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "type" VARCHAR(32) NOT NULL,
    "status" "MediaJobStatus" NOT NULL DEFAULT 'QUEUED',
    "asset_id" UUID,
    "payload" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "run_after" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "error" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_assets_tenant_id_in_library_status_idx" ON "media_assets"("tenant_id", "in_library", "status");

-- CreateIndex
CREATE INDEX "media_assets_tenant_id_kind_idx" ON "media_assets"("tenant_id", "kind");

-- CreateIndex
CREATE INDEX "media_assets_tenant_id_collection_id_idx" ON "media_assets"("tenant_id", "collection_id");

-- CreateIndex
CREATE INDEX "media_assets_tenant_id_captured_at_idx" ON "media_assets"("tenant_id", "captured_at");

-- CreateIndex
CREATE INDEX "media_assets_tenant_id_created_at_idx" ON "media_assets"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "media_assets_tenant_id_upload_batch_id_idx" ON "media_assets"("tenant_id", "upload_batch_id");

-- CreateIndex
CREATE INDEX "media_collections_tenant_id_parent_id_idx" ON "media_collections"("tenant_id", "parent_id");

-- CreateIndex
CREATE INDEX "media_collections_tenant_id_type_ref_id_idx" ON "media_collections"("tenant_id", "type", "ref_id");

-- CreateIndex
CREATE INDEX "media_tags_tenant_id_idx" ON "media_tags"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_tags_tenant_id_slug_key" ON "media_tags"("tenant_id", "slug");

-- CreateIndex
CREATE INDEX "media_asset_tags_tag_id_idx" ON "media_asset_tags"("tag_id");

-- CreateIndex
CREATE INDEX "media_asset_tags_tenant_id_idx" ON "media_asset_tags"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_upload_links_token_key" ON "media_upload_links"("token");

-- CreateIndex
CREATE INDEX "media_upload_links_tenant_id_idx" ON "media_upload_links"("tenant_id");

-- CreateIndex
CREATE INDEX "media_upload_batches_tenant_id_created_at_idx" ON "media_upload_batches"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "media_upload_batches_upload_link_id_idx" ON "media_upload_batches"("upload_link_id");

-- CreateIndex
CREATE INDEX "media_jobs_status_run_after_idx" ON "media_jobs"("status", "run_after");

-- CreateIndex
CREATE INDEX "media_jobs_tenant_id_idx" ON "media_jobs"("tenant_id");

-- CreateIndex
CREATE INDEX "media_jobs_asset_id_idx" ON "media_jobs"("asset_id");

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "media_collections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_upload_link_id_fkey" FOREIGN KEY ("upload_link_id") REFERENCES "media_upload_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_collections" ADD CONSTRAINT "media_collections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_collections" ADD CONSTRAINT "media_collections_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "media_collections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_tags" ADD CONSTRAINT "media_tags_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_asset_tags" ADD CONSTRAINT "media_asset_tags_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_asset_tags" ADD CONSTRAINT "media_asset_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "media_tags"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_asset_tags" ADD CONSTRAINT "media_asset_tags_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_upload_links" ADD CONSTRAINT "media_upload_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_upload_links" ADD CONSTRAINT "media_upload_links_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "media_collections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_upload_batches" ADD CONSTRAINT "media_upload_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_upload_batches" ADD CONSTRAINT "media_upload_batches_upload_link_id_fkey" FOREIGN KEY ("upload_link_id") REFERENCES "media_upload_links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_jobs" ADD CONSTRAINT "media_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_jobs" ADD CONSTRAINT "media_jobs_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

