-- CreateEnum
CREATE TYPE "WorshipSyncStatus" AS ENUM ('QUEUED', 'TRANSCRIBING', 'ALIGNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "worship_sync_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "song_id" UUID NOT NULL,
    "audio_url" VARCHAR(512) NOT NULL,
    "status" "WorshipSyncStatus" NOT NULL DEFAULT 'QUEUED',
    "error" VARCHAR(300),
    "transcript" JSONB,
    "matched_slides" INTEGER,
    "total_slides" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "worship_sync_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "worship_sync_jobs_status_created_at_idx" ON "worship_sync_jobs"("status", "created_at");

-- CreateIndex
CREATE INDEX "worship_sync_jobs_tenant_id_song_id_idx" ON "worship_sync_jobs"("tenant_id", "song_id");

-- AddForeignKey
ALTER TABLE "worship_sync_jobs" ADD CONSTRAINT "worship_sync_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worship_sync_jobs" ADD CONSTRAINT "worship_sync_jobs_song_id_fkey" FOREIGN KEY ("song_id") REFERENCES "worship_songs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

