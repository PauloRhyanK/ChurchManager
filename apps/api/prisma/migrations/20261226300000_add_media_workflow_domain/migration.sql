-- CreateEnum
CREATE TYPE "MediaChannel" AS ENUM ('INSTAGRAM', 'WHATSAPP', 'SCREEN', 'SITE', 'PRINT', 'PULPIT', 'OTHER');

-- CreateEnum
CREATE TYPE "MediaRequestStatus" AS ENUM ('RECEIVED', 'NEEDS_INFO', 'ACCEPTED', 'REJECTED', 'CANCELED');

-- CreateEnum
CREATE TYPE "MediaTaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'IN_APPROVAL', 'CHANGES_REQUESTED', 'APPROVED', 'PUBLISHED', 'CANCELED');

-- CreateEnum
CREATE TYPE "MediaApprovalDecision" AS ENUM ('APPROVED', 'APPROVED_WITH_NOTES', 'CHANGES_REQUESTED');

-- CreateEnum
CREATE TYPE "MediaApproverType" AS ENUM ('REQUESTER', 'COORDINATION', 'USER');

-- CreateEnum
CREATE TYPE "MediaApprovalStepStatus" AS ENUM ('WAITING', 'OPEN', 'DECIDED', 'SKIPPED');

-- CreateTable
CREATE TABLE "media_workflow_settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "briefing_enabled" BOOLEAN NOT NULL DEFAULT true,
    "briefing_intro" TEXT,
    "notify_emails" TEXT[],
    "approval_due_days" INTEGER NOT NULL DEFAULT 2,
    "max_rounds_before_alert" INTEGER NOT NULL DEFAULT 3,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_workflow_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_piece_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(255),
    "min_lead_days" INTEGER NOT NULL DEFAULT 7,
    "extra_questions" JSONB NOT NULL DEFAULT '[]',
    "default_checklist" JSONB NOT NULL DEFAULT '[]',
    "approval_chain" JSONB NOT NULL DEFAULT '[]',
    "show_in_briefing" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_piece_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "MediaRequestStatus" NOT NULL DEFAULT 'RECEIVED',
    "origin" VARCHAR(16) NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "urgent_reason" VARCHAR(500),
    "requester_name" VARCHAR(255) NOT NULL,
    "requester_phone" VARCHAR(20) NOT NULL,
    "requester_email" VARCHAR(255),
    "ministry_id" UUID,
    "ministry_other" VARCHAR(120),
    "event_id" UUID,
    "title" VARCHAR(160) NOT NULL,
    "objective" TEXT NOT NULL,
    "audience" VARCHAR(255),
    "mandatory_text" TEXT,
    "reference_links" TEXT[],
    "channels" "MediaChannel"[],
    "campaign_start_date" DATE,
    "due_date" DATE NOT NULL,
    "approver_name" VARCHAR(255),
    "approver_phone" VARCHAR(20),
    "approver_email" VARCHAR(255),
    "tracking_token_hash" CHAR(64) NOT NULL,
    "tracking_token_enc" TEXT NOT NULL,
    "triaged_by_id" UUID,
    "triaged_by_name" VARCHAR(255),
    "triaged_at" TIMESTAMP(3),
    "reject_reason" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_request_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "piece_type_id" UUID NOT NULL,
    "piece_type_name" VARCHAR(80) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "notes" VARCHAR(500),
    "late_by_days" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "media_request_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_request_attachments" (
    "request_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,

    CONSTRAINT "media_request_attachments_pkey" PRIMARY KEY ("request_id","asset_id")
);

-- CreateTable
CREATE TABLE "media_request_messages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "author" VARCHAR(16) NOT NULL,
    "author_id" UUID,
    "author_name" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_request_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_tasks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "request_id" UUID,
    "request_item_id" UUID,
    "piece_type_id" UUID,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "status" "MediaTaskStatus" NOT NULL DEFAULT 'TODO',
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "assignee_id" UUID,
    "due_date" DATE,
    "publish_date" DATE,
    "published_at" TIMESTAMP(3),
    "published_url" VARCHAR(500),
    "channels" "MediaChannel"[],
    "ministry_id" UUID,
    "event_id" UUID,
    "collection_id" UUID,
    "position" INTEGER NOT NULL DEFAULT 0,
    "approval_round" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMP(3),
    "approved_at" TIMESTAMP(3),
    "canceled_at" TIMESTAMP(3),
    "cancel_reason" VARCHAR(255),
    "created_by_id" UUID,
    "created_by_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_task_checklist_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "text" VARCHAR(255) NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "done_by_id" UUID,
    "done_at" TIMESTAMP(3),

    CONSTRAINT "media_task_checklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_task_assets" (
    "task_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "added_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_task_assets_pkey" PRIMARY KEY ("task_id","asset_id")
);

-- CreateTable
CREATE TABLE "media_task_comments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "author_id" UUID,
    "author_name" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_task_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_task_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "from_status" "MediaTaskStatus",
    "to_status" "MediaTaskStatus",
    "meta" JSONB,
    "actor_id" UUID,
    "actor_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_task_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_deliverables" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "notes" TEXT,
    "created_by_id" UUID,
    "created_by_name" VARCHAR(255),
    "sent_for_approval_at" TIMESTAMP(3),
    "final_decision" "MediaApprovalDecision",
    "decided_at" TIMESTAMP(3),
    "withdrawn_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_deliverables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_deliverable_files" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "deliverable_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "label" VARCHAR(80),
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "media_deliverable_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_approval_steps" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "deliverable_id" UUID NOT NULL,
    "step_order" INTEGER NOT NULL,
    "approver_type" "MediaApproverType" NOT NULL,
    "approver_user_id" UUID,
    "approver_name" VARCHAR(255) NOT NULL,
    "approver_email" VARCHAR(255),
    "approver_phone" VARCHAR(20),
    "token_hash" CHAR(64),
    "token_enc" TEXT,
    "status" "MediaApprovalStepStatus" NOT NULL DEFAULT 'WAITING',
    "decision" "MediaApprovalDecision",
    "decision_note" TEXT,
    "due_at" TIMESTAMP(3),
    "opened_at" TIMESTAMP(3),
    "decided_at" TIMESTAMP(3),
    "decided_by_id" UUID,
    "decided_by_name" VARCHAR(255),
    "decided_on_behalf" BOOLEAN NOT NULL DEFAULT false,
    "skip_reason" VARCHAR(255),
    "reminded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_annotations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "deliverable_file_id" UUID NOT NULL,
    "step_id" UUID,
    "author_id" UUID,
    "author_name" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "pos_x" DOUBLE PRECISION,
    "pos_y" DOUBLE PRECISION,
    "time_seconds" DOUBLE PRECISION,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_annotations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "media_workflow_settings_tenant_id_key" ON "media_workflow_settings"("tenant_id");

-- CreateIndex
CREATE INDEX "media_piece_types_tenant_id_idx" ON "media_piece_types"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_piece_types_tenant_id_name_key" ON "media_piece_types"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "media_requests_tracking_token_hash_key" ON "media_requests"("tracking_token_hash");

-- CreateIndex
CREATE INDEX "media_requests_tenant_id_status_idx" ON "media_requests"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "media_requests_tenant_id_due_date_idx" ON "media_requests"("tenant_id", "due_date");

-- CreateIndex
CREATE INDEX "media_requests_tenant_id_requester_phone_idx" ON "media_requests"("tenant_id", "requester_phone");

-- CreateIndex
CREATE UNIQUE INDEX "media_requests_tenant_id_number_key" ON "media_requests"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "media_request_items_tenant_id_idx" ON "media_request_items"("tenant_id");

-- CreateIndex
CREATE INDEX "media_request_items_request_id_idx" ON "media_request_items"("request_id");

-- CreateIndex
CREATE INDEX "media_request_attachments_tenant_id_idx" ON "media_request_attachments"("tenant_id");

-- CreateIndex
CREATE INDEX "media_request_messages_tenant_id_idx" ON "media_request_messages"("tenant_id");

-- CreateIndex
CREATE INDEX "media_request_messages_request_id_created_at_idx" ON "media_request_messages"("request_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "media_tasks_request_item_id_key" ON "media_tasks"("request_item_id");

-- CreateIndex
CREATE INDEX "media_tasks_tenant_id_status_position_idx" ON "media_tasks"("tenant_id", "status", "position");

-- CreateIndex
CREATE INDEX "media_tasks_tenant_id_assignee_id_idx" ON "media_tasks"("tenant_id", "assignee_id");

-- CreateIndex
CREATE INDEX "media_tasks_tenant_id_due_date_idx" ON "media_tasks"("tenant_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "media_tasks_tenant_id_number_key" ON "media_tasks"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "media_task_checklist_items_tenant_id_idx" ON "media_task_checklist_items"("tenant_id");

-- CreateIndex
CREATE INDEX "media_task_checklist_items_task_id_idx" ON "media_task_checklist_items"("task_id");

-- CreateIndex
CREATE INDEX "media_task_assets_asset_id_idx" ON "media_task_assets"("asset_id");

-- CreateIndex
CREATE INDEX "media_task_assets_tenant_id_idx" ON "media_task_assets"("tenant_id");

-- CreateIndex
CREATE INDEX "media_task_comments_tenant_id_idx" ON "media_task_comments"("tenant_id");

-- CreateIndex
CREATE INDEX "media_task_comments_task_id_created_at_idx" ON "media_task_comments"("task_id", "created_at");

-- CreateIndex
CREATE INDEX "media_task_events_tenant_id_idx" ON "media_task_events"("tenant_id");

-- CreateIndex
CREATE INDEX "media_task_events_task_id_created_at_idx" ON "media_task_events"("task_id", "created_at");

-- CreateIndex
CREATE INDEX "media_deliverables_tenant_id_idx" ON "media_deliverables"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_deliverables_task_id_version_key" ON "media_deliverables"("task_id", "version");

-- CreateIndex
CREATE INDEX "media_deliverable_files_tenant_id_idx" ON "media_deliverable_files"("tenant_id");

-- CreateIndex
CREATE INDEX "media_deliverable_files_deliverable_id_idx" ON "media_deliverable_files"("deliverable_id");

-- CreateIndex
CREATE INDEX "media_deliverable_files_asset_id_idx" ON "media_deliverable_files"("asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_approval_steps_token_hash_key" ON "media_approval_steps"("token_hash");

-- CreateIndex
CREATE INDEX "media_approval_steps_tenant_id_status_idx" ON "media_approval_steps"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "media_approval_steps_deliverable_id_step_order_key" ON "media_approval_steps"("deliverable_id", "step_order");

-- CreateIndex
CREATE INDEX "media_annotations_tenant_id_idx" ON "media_annotations"("tenant_id");

-- CreateIndex
CREATE INDEX "media_annotations_deliverable_file_id_idx" ON "media_annotations"("deliverable_file_id");

-- AddForeignKey
ALTER TABLE "media_workflow_settings" ADD CONSTRAINT "media_workflow_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_piece_types" ADD CONSTRAINT "media_piece_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_requests" ADD CONSTRAINT "media_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_request_items" ADD CONSTRAINT "media_request_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_request_items" ADD CONSTRAINT "media_request_items_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "media_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_request_items" ADD CONSTRAINT "media_request_items_piece_type_id_fkey" FOREIGN KEY ("piece_type_id") REFERENCES "media_piece_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_request_attachments" ADD CONSTRAINT "media_request_attachments_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "media_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_request_attachments" ADD CONSTRAINT "media_request_attachments_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_request_attachments" ADD CONSTRAINT "media_request_attachments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_request_messages" ADD CONSTRAINT "media_request_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_request_messages" ADD CONSTRAINT "media_request_messages_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "media_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_tasks" ADD CONSTRAINT "media_tasks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_tasks" ADD CONSTRAINT "media_tasks_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "media_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_tasks" ADD CONSTRAINT "media_tasks_request_item_id_fkey" FOREIGN KEY ("request_item_id") REFERENCES "media_request_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_tasks" ADD CONSTRAINT "media_tasks_piece_type_id_fkey" FOREIGN KEY ("piece_type_id") REFERENCES "media_piece_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_task_checklist_items" ADD CONSTRAINT "media_task_checklist_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_task_checklist_items" ADD CONSTRAINT "media_task_checklist_items_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "media_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_task_assets" ADD CONSTRAINT "media_task_assets_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "media_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_task_assets" ADD CONSTRAINT "media_task_assets_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "media_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_task_assets" ADD CONSTRAINT "media_task_assets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_task_comments" ADD CONSTRAINT "media_task_comments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_task_comments" ADD CONSTRAINT "media_task_comments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "media_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_task_events" ADD CONSTRAINT "media_task_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_task_events" ADD CONSTRAINT "media_task_events_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "media_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_deliverables" ADD CONSTRAINT "media_deliverables_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_deliverables" ADD CONSTRAINT "media_deliverables_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "media_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_deliverable_files" ADD CONSTRAINT "media_deliverable_files_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_deliverable_files" ADD CONSTRAINT "media_deliverable_files_deliverable_id_fkey" FOREIGN KEY ("deliverable_id") REFERENCES "media_deliverables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_deliverable_files" ADD CONSTRAINT "media_deliverable_files_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_approval_steps" ADD CONSTRAINT "media_approval_steps_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_approval_steps" ADD CONSTRAINT "media_approval_steps_deliverable_id_fkey" FOREIGN KEY ("deliverable_id") REFERENCES "media_deliverables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_annotations" ADD CONSTRAINT "media_annotations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_annotations" ADD CONSTRAINT "media_annotations_deliverable_file_id_fkey" FOREIGN KEY ("deliverable_file_id") REFERENCES "media_deliverable_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_annotations" ADD CONSTRAINT "media_annotations_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "media_approval_steps"("id") ON DELETE SET NULL ON UPDATE CASCADE;

