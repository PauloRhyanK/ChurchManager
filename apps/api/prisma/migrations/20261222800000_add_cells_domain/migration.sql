-- CreateEnum
CREATE TYPE "CellStatus" AS ENUM ('ACTIVE', 'CLOSED', 'MULTIPLIED');

-- CreateEnum
CREATE TYPE "CellFrequency" AS ENUM ('WEEKLY', 'BIWEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "CellKind" AS ENUM ('MIXED', 'MEN', 'WOMEN', 'COUPLES', 'YOUTH', 'TEENS', 'KIDS', 'SENIORS', 'OTHER');

-- CreateEnum
CREATE TYPE "CellLeaderRole" AS ENUM ('LEADER', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "CellPlanningEventType" AS ENUM ('COMMUNION', 'EVANGELISM', 'PRAYER', 'PLANNING', 'OTHER');

-- CreateEnum
CREATE TYPE "CellRoleKey" AS ENUM ('WORSHIP', 'HOSPITALITY', 'GROUP_ACTIVITY', 'WEEKLY_ATTENDANCE', 'CONNECTION_EVENTS');

-- CreateEnum
CREATE TYPE "CellConsolidationStatus" AS ENUM ('DECISION', 'TRIAGE', 'ASSIGNED', 'FOLLOWING', 'COMPLETED', 'INTERRUPTED');

-- CreateTable
CREATE TABLE "cell_node_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cell_node_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_nodes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" VARCHAR(120) NOT NULL,
    "branch_id" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cell_nodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_node_leaders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "node_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cell_node_leaders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_lessons" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "file_key" VARCHAR(512),
    "file_name" VARCHAR(255),
    "link_url" VARCHAR(2048),
    "published" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cell_lessons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cells" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "node_id" UUID,
    "branch_id" UUID,
    "origin_cell_id" UUID,
    "name" VARCHAR(160) NOT NULL,
    "kind" "CellKind" NOT NULL DEFAULT 'MIXED',
    "description" TEXT,
    "weekday" INTEGER,
    "starts_at" VARCHAR(5),
    "ends_at" VARCHAR(5),
    "frequency" "CellFrequency" NOT NULL DEFAULT 'WEEKLY',
    "zip_code" CHAR(8),
    "street" VARCHAR(255),
    "street_number" VARCHAR(20),
    "complement" VARCHAR(120),
    "district" VARCHAR(120),
    "city" VARCHAR(120),
    "state" CHAR(2),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "is_online" BOOLEAN NOT NULL DEFAULT false,
    "online_url" VARCHAR(2048),
    "is_public" BOOLEAN NOT NULL DEFAULT false,
    "status" "CellStatus" NOT NULL DEFAULT 'ACTIVE',
    "closed_at" TIMESTAMP(3),
    "closed_reason" VARCHAR(255),
    "multiplied_at" TIMESTAMP(3),
    "multiplication_date" DATE,
    "goal_participants" INTEGER,
    "new_host_member_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cells_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_leaders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cell_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "role" "CellLeaderRole" NOT NULL DEFAULT 'LEADER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cell_leaders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_participants" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cell_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "joined_at" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" DATE,
    "left_reason" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cell_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_meetings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cell_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "canceled" BOOLEAN NOT NULL DEFAULT false,
    "cancel_reason" VARCHAR(255),
    "speaker_member_id" UUID,
    "lesson_id" UUID,
    "other_topic" VARCHAR(255),
    "god_presence" INTEGER,
    "happenings" TEXT,
    "photo_key" VARCHAR(512),
    "supervisor_visit" BOOLEAN NOT NULL DEFAULT false,
    "decisions_count" INTEGER NOT NULL DEFAULT 0,
    "offering_cents" INTEGER NOT NULL DEFAULT 0,
    "ledger_entry_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cell_meetings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_attendances" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "meeting_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "present" BOOLEAN NOT NULL DEFAULT true,
    "is_visitor" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cell_attendances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_planning_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cell_id" UUID NOT NULL,
    "type" "CellPlanningEventType" NOT NULL DEFAULT 'COMMUNION',
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "all_day" BOOLEAN NOT NULL DEFAULT false,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "start_time" VARCHAR(5),
    "end_time" VARCHAR(5),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cell_planning_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_recesses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cell_id" UUID,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "reason" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cell_recesses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_role_assignments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cell_id" UUID NOT NULL,
    "role" "CellRoleKey" NOT NULL,
    "member_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cell_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_trainees" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cell_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cell_trainees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_consolidations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "cell_id" UUID,
    "meeting_id" UUID,
    "status" "CellConsolidationStatus" NOT NULL DEFAULT 'DECISION',
    "decision_date" DATE NOT NULL,
    "source" VARCHAR(120),
    "consolidator_member_id" UUID,
    "supervisor_member_id" UUID,
    "assigned_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "interrupted_reason" VARCHAR(255),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cell_consolidations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cell_consolidation_notes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "consolidation_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cell_consolidation_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cell_node_types_tenant_id_idx" ON "cell_node_types"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "cell_node_types_tenant_id_level_key" ON "cell_node_types"("tenant_id", "level");

-- CreateIndex
CREATE INDEX "cell_nodes_tenant_id_parent_id_idx" ON "cell_nodes"("tenant_id", "parent_id");

-- CreateIndex
CREATE INDEX "cell_node_leaders_tenant_id_member_id_idx" ON "cell_node_leaders"("tenant_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "cell_node_leaders_node_id_member_id_key" ON "cell_node_leaders"("node_id", "member_id");

-- CreateIndex
CREATE INDEX "cell_lessons_tenant_id_published_idx" ON "cell_lessons"("tenant_id", "published");

-- CreateIndex
CREATE INDEX "cells_tenant_id_status_idx" ON "cells"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "cells_tenant_id_node_id_idx" ON "cells"("tenant_id", "node_id");

-- CreateIndex
CREATE INDEX "cells_tenant_id_branch_id_idx" ON "cells"("tenant_id", "branch_id");

-- CreateIndex
CREATE INDEX "cell_leaders_tenant_id_member_id_idx" ON "cell_leaders"("tenant_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "cell_leaders_cell_id_member_id_key" ON "cell_leaders"("cell_id", "member_id");

-- CreateIndex
CREATE INDEX "cell_participants_tenant_id_cell_id_left_at_idx" ON "cell_participants"("tenant_id", "cell_id", "left_at");

-- CreateIndex
CREATE INDEX "cell_participants_tenant_id_member_id_idx" ON "cell_participants"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "cell_meetings_tenant_id_date_idx" ON "cell_meetings"("tenant_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "cell_meetings_cell_id_date_key" ON "cell_meetings"("cell_id", "date");

-- CreateIndex
CREATE INDEX "cell_attendances_tenant_id_member_id_idx" ON "cell_attendances"("tenant_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "cell_attendances_meeting_id_member_id_key" ON "cell_attendances"("meeting_id", "member_id");

-- CreateIndex
CREATE INDEX "cell_planning_events_tenant_id_cell_id_start_date_idx" ON "cell_planning_events"("tenant_id", "cell_id", "start_date");

-- CreateIndex
CREATE INDEX "cell_recesses_tenant_id_cell_id_start_date_idx" ON "cell_recesses"("tenant_id", "cell_id", "start_date");

-- CreateIndex
CREATE UNIQUE INDEX "cell_role_assignments_cell_id_role_key" ON "cell_role_assignments"("cell_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "cell_trainees_cell_id_member_id_key" ON "cell_trainees"("cell_id", "member_id");

-- CreateIndex
CREATE INDEX "cell_consolidations_tenant_id_status_idx" ON "cell_consolidations"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "cell_consolidations_tenant_id_member_id_idx" ON "cell_consolidations"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "cell_consolidation_notes_consolidation_id_idx" ON "cell_consolidation_notes"("consolidation_id");

-- AddForeignKey
ALTER TABLE "cell_node_types" ADD CONSTRAINT "cell_node_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_nodes" ADD CONSTRAINT "cell_nodes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_nodes" ADD CONSTRAINT "cell_nodes_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "cell_node_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_nodes" ADD CONSTRAINT "cell_nodes_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "cell_nodes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_node_leaders" ADD CONSTRAINT "cell_node_leaders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_node_leaders" ADD CONSTRAINT "cell_node_leaders_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "cell_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_lessons" ADD CONSTRAINT "cell_lessons_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cells" ADD CONSTRAINT "cells_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cells" ADD CONSTRAINT "cells_node_id_fkey" FOREIGN KEY ("node_id") REFERENCES "cell_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cells" ADD CONSTRAINT "cells_origin_cell_id_fkey" FOREIGN KEY ("origin_cell_id") REFERENCES "cells"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_leaders" ADD CONSTRAINT "cell_leaders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_leaders" ADD CONSTRAINT "cell_leaders_cell_id_fkey" FOREIGN KEY ("cell_id") REFERENCES "cells"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_participants" ADD CONSTRAINT "cell_participants_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_participants" ADD CONSTRAINT "cell_participants_cell_id_fkey" FOREIGN KEY ("cell_id") REFERENCES "cells"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_meetings" ADD CONSTRAINT "cell_meetings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_meetings" ADD CONSTRAINT "cell_meetings_cell_id_fkey" FOREIGN KEY ("cell_id") REFERENCES "cells"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_meetings" ADD CONSTRAINT "cell_meetings_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "cell_lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_attendances" ADD CONSTRAINT "cell_attendances_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_attendances" ADD CONSTRAINT "cell_attendances_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "cell_meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_planning_events" ADD CONSTRAINT "cell_planning_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_planning_events" ADD CONSTRAINT "cell_planning_events_cell_id_fkey" FOREIGN KEY ("cell_id") REFERENCES "cells"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_recesses" ADD CONSTRAINT "cell_recesses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_recesses" ADD CONSTRAINT "cell_recesses_cell_id_fkey" FOREIGN KEY ("cell_id") REFERENCES "cells"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_role_assignments" ADD CONSTRAINT "cell_role_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_role_assignments" ADD CONSTRAINT "cell_role_assignments_cell_id_fkey" FOREIGN KEY ("cell_id") REFERENCES "cells"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_trainees" ADD CONSTRAINT "cell_trainees_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_trainees" ADD CONSTRAINT "cell_trainees_cell_id_fkey" FOREIGN KEY ("cell_id") REFERENCES "cells"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_consolidations" ADD CONSTRAINT "cell_consolidations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_consolidations" ADD CONSTRAINT "cell_consolidations_cell_id_fkey" FOREIGN KEY ("cell_id") REFERENCES "cells"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_consolidation_notes" ADD CONSTRAINT "cell_consolidation_notes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cell_consolidation_notes" ADD CONSTRAINT "cell_consolidation_notes_consolidation_id_fkey" FOREIGN KEY ("consolidation_id") REFERENCES "cell_consolidations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

