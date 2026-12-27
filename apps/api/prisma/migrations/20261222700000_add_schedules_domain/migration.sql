-- CreateEnum
CREATE TYPE "ScalePeriod" AS ENUM ('MORNING', 'AFTERNOON', 'EVENING');

-- CreateEnum
CREATE TYPE "ScaleRoleStatus" AS ENUM ('PENDING_VALIDATION', 'VALIDATED');

-- CreateEnum
CREATE TYPE "ScalePeriodicity" AS ENUM ('DAILY', 'WEEKLY', 'BIWEEKLY', 'TRIWEEKLY', 'EVERY_28_DAYS', 'EVERY_35_DAYS', 'EVERY_42_DAYS', 'EVERY_49_DAYS', 'MONTHLY', 'QUARTERLY');

-- CreateEnum
CREATE TYPE "ScaleVolunteeringStatus" AS ENUM ('NOT_NOTIFIED', 'PENDING', 'CONFIRMED', 'DECLINED', 'SWAP_REQUESTED', 'PRESENT', 'CHECKED_OUT');

-- CreateEnum
CREATE TYPE "ScaleSwapStatus" AS ENUM ('OPEN', 'ACCEPTED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "scale_areas" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "ministry_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scale_areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_roles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "ministry_id" UUID NOT NULL,
    "area_id" UUID,
    "name" VARCHAR(120) NOT NULL,
    "instructions" TEXT,
    "is_generic" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scale_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_volunteer_roles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "status" "ScaleRoleStatus" NOT NULL DEFAULT 'VALIDATED',
    "priority" INTEGER NOT NULL DEFAULT 3,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scale_volunteer_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_availability" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "period" "ScalePeriod" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scale_availability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_blocks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "reason" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scale_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_teams" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "ministry_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(255),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scale_teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_team_members" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "role_id" UUID,

    CONSTRAINT "scale_team_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3),
    "location" VARCHAR(255),
    "branch_id" UUID,
    "worship_service_id" UUID,
    "event_id" UUID,
    "series_id" UUID,
    "periodicity" "ScalePeriodicity",
    "repeat_until" DATE,
    "opened" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scale_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_event_schedules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "ministry_id" UUID NOT NULL,
    "notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scale_event_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_slots" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "min_volunteers" INTEGER NOT NULL DEFAULT 1,
    "max_volunteers" INTEGER NOT NULL DEFAULT 1,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scale_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_volunteerings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "slot_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "status" "ScaleVolunteeringStatus" NOT NULL DEFAULT 'NOT_NOTIFIED',
    "auto_assigned" BOOLEAN NOT NULL DEFAULT false,
    "self_joined" BOOLEAN NOT NULL DEFAULT false,
    "warning" VARCHAR(64),
    "notified_at" TIMESTAMP(3),
    "responded_at" TIMESTAMP(3),
    "decline_reason" VARCHAR(255),
    "checkin_at" TIMESTAMP(3),
    "checkout_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scale_volunteerings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_swap_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "volunteering_id" UUID NOT NULL,
    "requested_by_member_id" UUID NOT NULL,
    "suggested_member_id" UUID,
    "replacement_member_id" UUID,
    "status" "ScaleSwapStatus" NOT NULL DEFAULT 'OPEN',
    "reason" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "scale_swap_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_event_history" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "actor_name" VARCHAR(255),
    "actor_id" UUID,
    "kind" VARCHAR(40) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scale_event_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_volunteering_tokens" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "volunteering_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scale_volunteering_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "auto_confirm" BOOLEAN NOT NULL DEFAULT false,
    "swap_allowed" BOOLEAN NOT NULL DEFAULT true,
    "swap_deadline_days" INTEGER NOT NULL DEFAULT 2,
    "max_days_per_week" INTEGER NOT NULL DEFAULT 2,
    "block_on_weekly_limit" BOOLEAN NOT NULL DEFAULT false,
    "require_role_validation" BOOLEAN NOT NULL DEFAULT false,
    "one_schedule_per_day" BOOLEAN NOT NULL DEFAULT false,
    "notify_leaders_on_swap" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scale_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scale_ministry_settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "ministry_id" UUID NOT NULL,
    "auto_confirm" BOOLEAN,
    "swap_allowed" BOOLEAN,
    "swap_deadline_days" INTEGER,
    "max_days_per_week" INTEGER,
    "require_role_validation" BOOLEAN,
    "one_schedule_per_day" BOOLEAN,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scale_ministry_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scale_areas_tenant_id_ministry_id_idx" ON "scale_areas"("tenant_id", "ministry_id");

-- CreateIndex
CREATE INDEX "scale_roles_tenant_id_ministry_id_idx" ON "scale_roles"("tenant_id", "ministry_id");

-- CreateIndex
CREATE INDEX "scale_volunteer_roles_tenant_id_member_id_idx" ON "scale_volunteer_roles"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "scale_volunteer_roles_role_id_idx" ON "scale_volunteer_roles"("role_id");

-- CreateIndex
CREATE UNIQUE INDEX "scale_volunteer_roles_member_id_role_id_key" ON "scale_volunteer_roles"("member_id", "role_id");

-- CreateIndex
CREATE INDEX "scale_availability_tenant_id_member_id_idx" ON "scale_availability"("tenant_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "scale_availability_member_id_weekday_period_key" ON "scale_availability"("member_id", "weekday", "period");

-- CreateIndex
CREATE INDEX "scale_blocks_tenant_id_member_id_idx" ON "scale_blocks"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "scale_blocks_tenant_id_starts_at_ends_at_idx" ON "scale_blocks"("tenant_id", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "scale_teams_tenant_id_ministry_id_idx" ON "scale_teams"("tenant_id", "ministry_id");

-- CreateIndex
CREATE INDEX "scale_team_members_tenant_id_member_id_idx" ON "scale_team_members"("tenant_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "scale_team_members_team_id_member_id_role_id_key" ON "scale_team_members"("team_id", "member_id", "role_id");

-- CreateIndex
CREATE INDEX "scale_events_tenant_id_starts_at_idx" ON "scale_events"("tenant_id", "starts_at");

-- CreateIndex
CREATE INDEX "scale_events_tenant_id_series_id_idx" ON "scale_events"("tenant_id", "series_id");

-- CreateIndex
CREATE INDEX "scale_events_worship_service_id_idx" ON "scale_events"("worship_service_id");

-- CreateIndex
CREATE INDEX "scale_events_event_id_idx" ON "scale_events"("event_id");

-- CreateIndex
CREATE INDEX "scale_event_schedules_tenant_id_ministry_id_idx" ON "scale_event_schedules"("tenant_id", "ministry_id");

-- CreateIndex
CREATE UNIQUE INDEX "scale_event_schedules_event_id_ministry_id_key" ON "scale_event_schedules"("event_id", "ministry_id");

-- CreateIndex
CREATE INDEX "scale_slots_tenant_id_idx" ON "scale_slots"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "scale_slots_schedule_id_role_id_key" ON "scale_slots"("schedule_id", "role_id");

-- CreateIndex
CREATE INDEX "scale_volunteerings_tenant_id_member_id_status_idx" ON "scale_volunteerings"("tenant_id", "member_id", "status");

-- CreateIndex
CREATE INDEX "scale_volunteerings_event_id_idx" ON "scale_volunteerings"("event_id");

-- CreateIndex
CREATE INDEX "scale_volunteerings_schedule_id_idx" ON "scale_volunteerings"("schedule_id");

-- CreateIndex
CREATE UNIQUE INDEX "scale_volunteerings_slot_id_member_id_key" ON "scale_volunteerings"("slot_id", "member_id");

-- CreateIndex
CREATE INDEX "scale_swap_requests_tenant_id_status_idx" ON "scale_swap_requests"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "scale_swap_requests_volunteering_id_idx" ON "scale_swap_requests"("volunteering_id");

-- CreateIndex
CREATE INDEX "scale_event_history_event_id_created_at_idx" ON "scale_event_history"("event_id", "created_at");

-- CreateIndex
CREATE INDEX "scale_event_history_tenant_id_idx" ON "scale_event_history"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "scale_volunteering_tokens_token_hash_key" ON "scale_volunteering_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "scale_volunteering_tokens_volunteering_id_idx" ON "scale_volunteering_tokens"("volunteering_id");

-- CreateIndex
CREATE UNIQUE INDEX "scale_settings_tenant_id_key" ON "scale_settings"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "scale_ministry_settings_tenant_id_ministry_id_key" ON "scale_ministry_settings"("tenant_id", "ministry_id");

-- AddForeignKey
ALTER TABLE "scale_areas" ADD CONSTRAINT "scale_areas_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_roles" ADD CONSTRAINT "scale_roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_roles" ADD CONSTRAINT "scale_roles_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "scale_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_volunteer_roles" ADD CONSTRAINT "scale_volunteer_roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_volunteer_roles" ADD CONSTRAINT "scale_volunteer_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "scale_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_availability" ADD CONSTRAINT "scale_availability_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_blocks" ADD CONSTRAINT "scale_blocks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_teams" ADD CONSTRAINT "scale_teams_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_team_members" ADD CONSTRAINT "scale_team_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_team_members" ADD CONSTRAINT "scale_team_members_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "scale_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_team_members" ADD CONSTRAINT "scale_team_members_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "scale_roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_events" ADD CONSTRAINT "scale_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_event_schedules" ADD CONSTRAINT "scale_event_schedules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_event_schedules" ADD CONSTRAINT "scale_event_schedules_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "scale_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_slots" ADD CONSTRAINT "scale_slots_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_slots" ADD CONSTRAINT "scale_slots_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "scale_event_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_slots" ADD CONSTRAINT "scale_slots_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "scale_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_volunteerings" ADD CONSTRAINT "scale_volunteerings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_volunteerings" ADD CONSTRAINT "scale_volunteerings_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "scale_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_volunteerings" ADD CONSTRAINT "scale_volunteerings_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "scale_event_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_volunteerings" ADD CONSTRAINT "scale_volunteerings_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "scale_slots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_volunteerings" ADD CONSTRAINT "scale_volunteerings_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "scale_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_swap_requests" ADD CONSTRAINT "scale_swap_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_swap_requests" ADD CONSTRAINT "scale_swap_requests_volunteering_id_fkey" FOREIGN KEY ("volunteering_id") REFERENCES "scale_volunteerings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_event_history" ADD CONSTRAINT "scale_event_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_event_history" ADD CONSTRAINT "scale_event_history_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "scale_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_volunteering_tokens" ADD CONSTRAINT "scale_volunteering_tokens_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_volunteering_tokens" ADD CONSTRAINT "scale_volunteering_tokens_volunteering_id_fkey" FOREIGN KEY ("volunteering_id") REFERENCES "scale_volunteerings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_settings" ADD CONSTRAINT "scale_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scale_ministry_settings" ADD CONSTRAINT "scale_ministry_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

