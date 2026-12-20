-- CreateEnum
CREATE TYPE "LedgerAccountKind" AS ENUM ('BANK', 'CASH', 'GATEWAY', 'INVESTMENT');

-- CreateEnum
CREATE TYPE "LedgerCategoryKind" AS ENUM ('INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "LedgerEntryKind" AS ENUM ('INCOME', 'EXPENSE', 'TRANSFER');

-- CreateEnum
CREATE TYPE "LedgerEntryStatus" AS ENUM ('OPEN', 'PAID', 'CANCELED');

-- CreateEnum
CREATE TYPE "LedgerApprovalStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "LedgerEntrySource" AS ENUM ('MANUAL', 'RECURRENCE', 'TITHE', 'CASH_COUNT', 'ASAAS', 'EVENT', 'CELL', 'IMPORT');

-- CreateEnum
CREATE TYPE "LedgerPaymentMethod" AS ENUM ('CASH', 'PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'BOLETO', 'BANK_TRANSFER', 'CHECK', 'OTHER');

-- CreateEnum
CREATE TYPE "LedgerCostCenterKind" AS ENUM ('GENERAL', 'MINISTRY', 'BRANCH', 'EVENT', 'CELL', 'PROJECT');

-- CreateEnum
CREATE TYPE "LedgerRecurrenceFrequency" AS ENUM ('WEEKLY', 'BIWEEKLY', 'MONTHLY', 'BIMONTHLY', 'QUARTERLY', 'SEMIANNUAL', 'YEARLY');

-- CreateEnum
CREATE TYPE "LedgerCashCountStatus" AS ENUM ('DRAFT', 'COUNTED', 'CONFERRED', 'POSTED', 'CANCELED');

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID,
    "name" VARCHAR(120) NOT NULL,
    "kind" "LedgerAccountKind" NOT NULL,
    "bank_name" VARCHAR(120),
    "agency" VARCHAR(20),
    "account_number" VARCHAR(32),
    "pix_key" VARCHAR(140),
    "opening_balance_cents" INTEGER NOT NULL DEFAULT 0,
    "opening_balance_date" DATE NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_categories" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "parent_id" UUID,
    "kind" "LedgerCategoryKind" NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "code" VARCHAR(20),
    "system_key" VARCHAR(64),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_cost_centers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "code" VARCHAR(20),
    "kind" "LedgerCostCenterKind" NOT NULL DEFAULT 'GENERAL',
    "branch_id" UUID,
    "ministry_id" UUID,
    "event_id" UUID,
    "cell_id" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_cost_centers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_contacts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "is_company" BOOLEAN NOT NULL DEFAULT true,
    "document" VARCHAR(14),
    "email" VARCHAR(255),
    "phone" VARCHAR(20),
    "pix_key" VARCHAR(140),
    "member_id" UUID,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID,
    "kind" "LedgerEntryKind" NOT NULL,
    "status" "LedgerEntryStatus" NOT NULL DEFAULT 'OPEN',
    "description" VARCHAR(255) NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "interest_cents" INTEGER NOT NULL DEFAULT 0,
    "fine_cents" INTEGER NOT NULL DEFAULT 0,
    "discount_cents" INTEGER NOT NULL DEFAULT 0,
    "paid_amount_cents" INTEGER,
    "competence_date" DATE NOT NULL,
    "due_date" DATE,
    "paid_at" DATE,
    "account_id" UUID NOT NULL,
    "transfer_account_id" UUID,
    "category_id" UUID,
    "payment_method" "LedgerPaymentMethod",
    "contact_id" UUID,
    "member_id" UUID,
    "document_number" VARCHAR(64),
    "notes" TEXT,
    "source" "LedgerEntrySource" NOT NULL DEFAULT 'MANUAL',
    "source_ref" VARCHAR(128),
    "recurrence_id" UUID,
    "installment_group_id" UUID,
    "installment_number" INTEGER,
    "installment_total" INTEGER,
    "approval_status" "LedgerApprovalStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
    "approved_by_id" UUID,
    "approved_by_name" VARCHAR(255),
    "approved_at" TIMESTAMP(3),
    "approval_note" VARCHAR(255),
    "cash_count_id" UUID,
    "reconciled_at" TIMESTAMP(3),
    "canceled_at" TIMESTAMP(3),
    "cancel_reason" VARCHAR(255),
    "created_by_id" UUID,
    "created_by_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entry_splits" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "cost_center_id" UUID NOT NULL,
    "amount_cents" INTEGER NOT NULL,

    CONSTRAINT "ledger_entry_splits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_attachments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "file_key" VARCHAR(512) NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "content_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID,
    "uploaded_by_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_recurrences" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "kind" "LedgerEntryKind" NOT NULL,
    "description" VARCHAR(255) NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "frequency" "LedgerRecurrenceFrequency" NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "generated_until" DATE,
    "template" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_recurrences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_period_closes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'CLOSED',
    "closing_balance_cents" INTEGER,
    "closed_by_id" UUID,
    "closed_by_name" VARCHAR(255),
    "closed_at" TIMESTAMP(3),
    "reopened_by_id" UUID,
    "reopened_by_name" VARCHAR(255),
    "reopened_at" TIMESTAMP(3),
    "note" VARCHAR(255),

    CONSTRAINT "ledger_period_closes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_cash_counts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID,
    "worship_service_id" UUID,
    "account_id" UUID NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "status" "LedgerCashCountStatus" NOT NULL DEFAULT 'DRAFT',
    "counter_one_id" UUID,
    "counter_one_name" VARCHAR(255),
    "counter_two_id" UUID,
    "counter_two_name" VARCHAR(255),
    "counted_total_cents" INTEGER NOT NULL DEFAULT 0,
    "conferred_total_cents" INTEGER,
    "difference_reason" VARCHAR(255),
    "notes" TEXT,
    "posted_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_cash_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_cash_count_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "cash_count_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "cost_center_id" UUID,
    "payment_method" "LedgerPaymentMethod" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "member_id" UUID,
    "envelope_number" VARCHAR(32),
    "note" VARCHAR(255),

    CONSTRAINT "ledger_cash_count_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_budgets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID,
    "year" INTEGER NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_budget_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "budget_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "cost_center_id" UUID,
    "month" INTEGER NOT NULL,
    "amount_cents" INTEGER NOT NULL,

    CONSTRAINT "ledger_budget_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_bank_imports" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "period_start" DATE,
    "period_end" DATE,
    "imported_by_id" UUID,
    "imported_by_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_bank_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_bank_import_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "fit_id" VARCHAR(128) NOT NULL,
    "posted_at" DATE NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "memo" VARCHAR(255),
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "matched_entry_id" UUID,

    CONSTRAINT "ledger_bank_import_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_settings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "approval_threshold_cents" INTEGER,
    "gateway_account_id" UUID,
    "cotas_category_id" UUID,
    "events_category_id" UUID,
    "tithe_category_id" UUID,
    "offering_category_id" UUID,
    "remittance_percent_bps" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ledger_accounts_tenant_id_idx" ON "ledger_accounts"("tenant_id");

-- CreateIndex
CREATE INDEX "ledger_accounts_tenant_id_branch_id_idx" ON "ledger_accounts"("tenant_id", "branch_id");

-- CreateIndex
CREATE INDEX "ledger_categories_tenant_id_kind_idx" ON "ledger_categories"("tenant_id", "kind");

-- CreateIndex
CREATE INDEX "ledger_categories_parent_id_idx" ON "ledger_categories"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_categories_tenant_id_system_key_key" ON "ledger_categories"("tenant_id", "system_key");

-- CreateIndex
CREATE INDEX "ledger_cost_centers_tenant_id_idx" ON "ledger_cost_centers"("tenant_id");

-- CreateIndex
CREATE INDEX "ledger_contacts_tenant_id_idx" ON "ledger_contacts"("tenant_id");

-- CreateIndex
CREATE INDEX "ledger_contacts_tenant_id_document_idx" ON "ledger_contacts"("tenant_id", "document");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_competence_date_idx" ON "ledger_entries"("tenant_id", "competence_date");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_paid_at_idx" ON "ledger_entries"("tenant_id", "paid_at");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_status_due_date_idx" ON "ledger_entries"("tenant_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_account_id_idx" ON "ledger_entries"("tenant_id", "account_id");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_category_id_idx" ON "ledger_entries"("tenant_id", "category_id");

-- CreateIndex
CREATE INDEX "ledger_entries_tenant_id_member_id_idx" ON "ledger_entries"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "ledger_entries_installment_group_id_idx" ON "ledger_entries"("installment_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_tenant_id_source_source_ref_key" ON "ledger_entries"("tenant_id", "source", "source_ref");

-- CreateIndex
CREATE INDEX "ledger_entry_splits_tenant_id_cost_center_id_idx" ON "ledger_entry_splits"("tenant_id", "cost_center_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entry_splits_entry_id_cost_center_id_key" ON "ledger_entry_splits"("entry_id", "cost_center_id");

-- CreateIndex
CREATE INDEX "ledger_attachments_tenant_id_idx" ON "ledger_attachments"("tenant_id");

-- CreateIndex
CREATE INDEX "ledger_attachments_entry_id_idx" ON "ledger_attachments"("entry_id");

-- CreateIndex
CREATE INDEX "ledger_recurrences_tenant_id_active_idx" ON "ledger_recurrences"("tenant_id", "active");

-- CreateIndex
CREATE INDEX "ledger_period_closes_tenant_id_idx" ON "ledger_period_closes"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_period_closes_account_id_year_month_key" ON "ledger_period_closes"("account_id", "year", "month");

-- CreateIndex
CREATE INDEX "ledger_cash_counts_tenant_id_occurred_at_idx" ON "ledger_cash_counts"("tenant_id", "occurred_at");

-- CreateIndex
CREATE INDEX "ledger_cash_count_lines_tenant_id_idx" ON "ledger_cash_count_lines"("tenant_id");

-- CreateIndex
CREATE INDEX "ledger_cash_count_lines_cash_count_id_idx" ON "ledger_cash_count_lines"("cash_count_id");

-- CreateIndex
CREATE INDEX "ledger_cash_count_lines_tenant_id_member_id_idx" ON "ledger_cash_count_lines"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "ledger_budgets_tenant_id_year_idx" ON "ledger_budgets"("tenant_id", "year");

-- CreateIndex
CREATE INDEX "ledger_budget_lines_tenant_id_idx" ON "ledger_budget_lines"("tenant_id");

-- CreateIndex
CREATE INDEX "ledger_budget_lines_budget_id_month_idx" ON "ledger_budget_lines"("budget_id", "month");

-- CreateIndex
CREATE INDEX "ledger_bank_imports_tenant_id_idx" ON "ledger_bank_imports"("tenant_id");

-- CreateIndex
CREATE INDEX "ledger_bank_import_lines_tenant_id_status_idx" ON "ledger_bank_import_lines"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_bank_import_lines_account_id_fit_id_key" ON "ledger_bank_import_lines"("account_id", "fit_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_settings_tenant_id_key" ON "ledger_settings"("tenant_id");

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_categories" ADD CONSTRAINT "ledger_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_categories" ADD CONSTRAINT "ledger_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "ledger_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_cost_centers" ADD CONSTRAINT "ledger_cost_centers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_contacts" ADD CONSTRAINT "ledger_contacts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transfer_account_id_fkey" FOREIGN KEY ("transfer_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "ledger_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "ledger_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_recurrence_id_fkey" FOREIGN KEY ("recurrence_id") REFERENCES "ledger_recurrences"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_cash_count_id_fkey" FOREIGN KEY ("cash_count_id") REFERENCES "ledger_cash_counts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry_splits" ADD CONSTRAINT "ledger_entry_splits_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry_splits" ADD CONSTRAINT "ledger_entry_splits_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "ledger_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry_splits" ADD CONSTRAINT "ledger_entry_splits_cost_center_id_fkey" FOREIGN KEY ("cost_center_id") REFERENCES "ledger_cost_centers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_attachments" ADD CONSTRAINT "ledger_attachments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_attachments" ADD CONSTRAINT "ledger_attachments_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "ledger_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_recurrences" ADD CONSTRAINT "ledger_recurrences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_period_closes" ADD CONSTRAINT "ledger_period_closes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_period_closes" ADD CONSTRAINT "ledger_period_closes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_cash_counts" ADD CONSTRAINT "ledger_cash_counts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_cash_counts" ADD CONSTRAINT "ledger_cash_counts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_cash_count_lines" ADD CONSTRAINT "ledger_cash_count_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_cash_count_lines" ADD CONSTRAINT "ledger_cash_count_lines_cash_count_id_fkey" FOREIGN KEY ("cash_count_id") REFERENCES "ledger_cash_counts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_cash_count_lines" ADD CONSTRAINT "ledger_cash_count_lines_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "ledger_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_cash_count_lines" ADD CONSTRAINT "ledger_cash_count_lines_cost_center_id_fkey" FOREIGN KEY ("cost_center_id") REFERENCES "ledger_cost_centers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_budgets" ADD CONSTRAINT "ledger_budgets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_budget_lines" ADD CONSTRAINT "ledger_budget_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_budget_lines" ADD CONSTRAINT "ledger_budget_lines_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "ledger_budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_budget_lines" ADD CONSTRAINT "ledger_budget_lines_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "ledger_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_budget_lines" ADD CONSTRAINT "ledger_budget_lines_cost_center_id_fkey" FOREIGN KEY ("cost_center_id") REFERENCES "ledger_cost_centers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_bank_imports" ADD CONSTRAINT "ledger_bank_imports_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_bank_imports" ADD CONSTRAINT "ledger_bank_imports_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_bank_import_lines" ADD CONSTRAINT "ledger_bank_import_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_bank_import_lines" ADD CONSTRAINT "ledger_bank_import_lines_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "ledger_bank_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_bank_import_lines" ADD CONSTRAINT "ledger_bank_import_lines_matched_entry_id_fkey" FOREIGN KEY ("matched_entry_id") REFERENCES "ledger_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_settings" ADD CONSTRAINT "ledger_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

