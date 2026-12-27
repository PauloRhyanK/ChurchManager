-- CreateEnum
CREATE TYPE "MediaRuleTrigger" AS ENUM ('TASK_CREATED', 'TASK_MOVED', 'TASK_STALE', 'PUBLISH_DATE');

-- CreateEnum
CREATE TYPE "MediaRuleAction" AS ENUM ('ASSIGN', 'ADD_CHECKLIST', 'NOTIFY');

-- CreateEnum
CREATE TYPE "MediaRuleRunOutcome" AS ENUM ('APPLIED', 'SKIPPED', 'FAILED');

-- CreateTable
CREATE TABLE "media_rules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "trigger" "MediaRuleTrigger" NOT NULL,
    "trigger_params" JSONB NOT NULL DEFAULT '{}',
    "conditions" JSONB NOT NULL DEFAULT '{}',
    "action" "MediaRuleAction" NOT NULL,
    "action_params" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "disabled_reason" VARCHAR(255),
    "created_by_id" UUID,
    "created_by_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_rule_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "dedupe_key" VARCHAR(120) NOT NULL,
    "outcome" "MediaRuleRunOutcome" NOT NULL,
    "detail" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_rule_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_rules_tenant_id_active_trigger_idx" ON "media_rules"("tenant_id", "active", "trigger");

-- CreateIndex
CREATE INDEX "media_rule_runs_tenant_id_created_at_idx" ON "media_rule_runs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "media_rule_runs_task_id_idx" ON "media_rule_runs"("task_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_rule_runs_rule_id_dedupe_key_key" ON "media_rule_runs"("rule_id", "dedupe_key");

-- AddForeignKey
ALTER TABLE "media_rules" ADD CONSTRAINT "media_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_rule_runs" ADD CONSTRAINT "media_rule_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_rule_runs" ADD CONSTRAINT "media_rule_runs_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "media_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

