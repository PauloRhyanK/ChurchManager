-- CreateEnum
CREATE TYPE "MediaFaceEnrollmentSource" AS ENUM ('PANEL', 'SITE');

-- CreateEnum
CREATE TYPE "MediaFaceEnrollmentStatus" AS ENUM ('PENDING_REVIEW', 'ACTIVE', 'REJECTED');

-- CreateEnum
CREATE TYPE "MediaRecognitionStatus" AS ENUM ('INDEXING', 'MATCHING', 'DONE', 'FAILED', 'PURGED');

-- CreateEnum
CREATE TYPE "MediaPersonMatchSource" AS ENUM ('ENGINE', 'MANUAL');

-- CreateEnum
CREATE TYPE "MediaPersonMatchStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

-- AlterTable
ALTER TABLE "media_album_photos" ADD COLUMN "auto_excluded" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "faces_indexed_at" TIMESTAMP(3),
ADD COLUMN "minor_override" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "media_face_enrollments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "consent_id" UUID NOT NULL,
    "source" "MediaFaceEnrollmentSource" NOT NULL,
    "status" "MediaFaceEnrollmentStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "photo_key" VARCHAR(512) NOT NULL,
    "declared_birth_date" DATE,
    "captured_by_id" UUID,
    "captured_by_name" VARCHAR(255),
    "reviewed_by_id" UUID,
    "reviewed_by_name" VARCHAR(255),
    "reviewed_at" TIMESTAMP(3),
    "reject_reason" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_face_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_album_recognitions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "album_id" UUID NOT NULL,
    "engine" VARCHAR(32) NOT NULL,
    "collection_id" VARCHAR(255),
    "status" "MediaRecognitionStatus" NOT NULL DEFAULT 'INDEXING',
    "photos_total" INTEGER NOT NULL DEFAULT 0,
    "photos_indexed" INTEGER NOT NULL DEFAULT 0,
    "photos_failed" INTEGER NOT NULL DEFAULT 0,
    "faces_indexed" INTEGER NOT NULL DEFAULT 0,
    "minors_skipped" INTEGER NOT NULL DEFAULT 0,
    "members_total" INTEGER NOT NULL DEFAULT 0,
    "members_searched" INTEGER NOT NULL DEFAULT 0,
    "engine_calls" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "index_expires_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),
    "purged_at" TIMESTAMP(3),
    "purge_reason" VARCHAR(16),
    "error" VARCHAR(500),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_album_recognitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_faces" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "album_id" UUID NOT NULL,
    "album_photo_id" UUID NOT NULL,
    "engine_face_id" VARCHAR(64),
    "box_left" DOUBLE PRECISION NOT NULL,
    "box_top" DOUBLE PRECISION NOT NULL,
    "box_width" DOUBLE PRECISION NOT NULL,
    "box_height" DOUBLE PRECISION NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "minor" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_faces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_person_matches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "album_id" UUID NOT NULL,
    "album_photo_id" UUID NOT NULL,
    "face_id" UUID,
    "member_id" UUID NOT NULL,
    "source" "MediaPersonMatchSource" NOT NULL,
    "status" "MediaPersonMatchStatus" NOT NULL DEFAULT 'PENDING',
    "similarity" DOUBLE PRECISION,
    "decided_by_id" UUID,
    "decided_by_name" VARCHAR(255),
    "decided_at" TIMESTAMP(3),
    "rejected_by" VARCHAR(16),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_person_matches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "media_face_enrollments_member_id_key" ON "media_face_enrollments"("member_id");

-- CreateIndex
CREATE INDEX "media_face_enrollments_tenant_id_status_idx" ON "media_face_enrollments"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "media_album_recognitions_album_id_key" ON "media_album_recognitions"("album_id");

-- CreateIndex
CREATE INDEX "media_album_recognitions_tenant_id_idx" ON "media_album_recognitions"("tenant_id");

-- CreateIndex
CREATE INDEX "media_album_recognitions_status_index_expires_at_idx" ON "media_album_recognitions"("status", "index_expires_at");

-- CreateIndex
CREATE INDEX "media_faces_tenant_id_idx" ON "media_faces"("tenant_id");

-- CreateIndex
CREATE INDEX "media_faces_album_photo_id_idx" ON "media_faces"("album_photo_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_faces_album_id_engine_face_id_key" ON "media_faces"("album_id", "engine_face_id");

-- CreateIndex
CREATE INDEX "media_person_matches_tenant_id_idx" ON "media_person_matches"("tenant_id");

-- CreateIndex
CREATE INDEX "media_person_matches_album_id_status_idx" ON "media_person_matches"("album_id", "status");

-- CreateIndex
CREATE INDEX "media_person_matches_member_id_status_idx" ON "media_person_matches"("member_id", "status");

-- CreateIndex
CREATE INDEX "media_person_matches_face_id_idx" ON "media_person_matches"("face_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_person_matches_album_photo_id_member_id_key" ON "media_person_matches"("album_photo_id", "member_id");

-- AddForeignKey
ALTER TABLE "media_face_enrollments" ADD CONSTRAINT "media_face_enrollments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_face_enrollments" ADD CONSTRAINT "media_face_enrollments_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_album_recognitions" ADD CONSTRAINT "media_album_recognitions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_album_recognitions" ADD CONSTRAINT "media_album_recognitions_album_id_fkey" FOREIGN KEY ("album_id") REFERENCES "media_albums"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_faces" ADD CONSTRAINT "media_faces_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_faces" ADD CONSTRAINT "media_faces_album_photo_id_fkey" FOREIGN KEY ("album_photo_id") REFERENCES "media_album_photos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_person_matches" ADD CONSTRAINT "media_person_matches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_person_matches" ADD CONSTRAINT "media_person_matches_album_photo_id_fkey" FOREIGN KEY ("album_photo_id") REFERENCES "media_album_photos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_person_matches" ADD CONSTRAINT "media_person_matches_face_id_fkey" FOREIGN KEY ("face_id") REFERENCES "media_faces"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_person_matches" ADD CONSTRAINT "media_person_matches_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

