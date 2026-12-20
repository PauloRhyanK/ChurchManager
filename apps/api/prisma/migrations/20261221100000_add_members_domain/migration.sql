-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('VISITOR', 'ATTENDEE', 'MEMBER', 'INACTIVE', 'REMOVED', 'DECEASED');

-- CreateEnum
CREATE TYPE "MemberSex" AS ENUM ('MALE', 'FEMALE');

-- CreateEnum
CREATE TYPE "MemberMaritalStatus" AS ENUM ('SINGLE', 'MARRIED', 'STABLE_UNION', 'DIVORCED', 'WIDOWED');

-- CreateEnum
CREATE TYPE "MemberAdmissionType" AS ENUM ('BAPTISM', 'TRANSFER', 'ACCLAMATION', 'PROFESSION_OF_FAITH', 'RECONCILIATION');

-- CreateEnum
CREATE TYPE "MemberRelationType" AS ENUM ('SPOUSE', 'PARENT', 'CHILD', 'SIBLING', 'GRANDPARENT', 'GRANDCHILD', 'GUARDIAN', 'OTHER');

-- CreateEnum
CREATE TYPE "MemberConsentPurpose" AS ENUM ('REGISTRATION', 'IMAGE', 'BIOMETRICS', 'COMMUNICATION');

-- CreateEnum
CREATE TYPE "MemberFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT');

-- AlterTable
ALTER TABLE "admin_users" ADD COLUMN     "member_id" UUID;

-- AlterTable
ALTER TABLE "event_registrations" ADD COLUMN     "member_id" UUID;

-- AlterTable
ALTER TABLE "financial_payer_profiles" ADD COLUMN     "memberId" UUID;

-- CreateTable
CREATE TABLE "members" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "branch_id" UUID,
    "title_id" UUID,
    "registration_number" INTEGER,
    "full_name" VARCHAR(255) NOT NULL,
    "social_name" VARCHAR(255),
    "cpf" CHAR(11),
    "rg" VARCHAR(32),
    "birth_date" DATE,
    "sex" "MemberSex",
    "marital_status" "MemberMaritalStatus",
    "wedding_date" DATE,
    "email" VARCHAR(255),
    "phone" VARCHAR(20),
    "phone_is_whatsapp" BOOLEAN NOT NULL DEFAULT true,
    "zip_code" CHAR(8),
    "street" VARCHAR(255),
    "street_number" VARCHAR(20),
    "complement" VARCHAR(120),
    "district" VARCHAR(120),
    "city" VARCHAR(120),
    "state" CHAR(2),
    "photo_key" VARCHAR(512),
    "status" "MemberStatus" NOT NULL DEFAULT 'VISITOR',
    "status_changed_at" TIMESTAMP(3),
    "status_reason" VARCHAR(255),
    "conversion_date" DATE,
    "water_baptism_date" DATE,
    "water_baptism_church" VARCHAR(255),
    "holy_spirit_baptism_date" DATE,
    "membership_date" DATE,
    "admission_type" "MemberAdmissionType",
    "origin_church" VARCHAR(255),
    "occupation" VARCHAR(120),
    "education" VARCHAR(120),
    "how_found_church" VARCHAR(255),
    "admin_notes" TEXT,
    "legacy_user_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_titles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_titles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_relationships" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "related_member_id" UUID,
    "related_name" VARCHAR(255),
    "type" "MemberRelationType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_ministries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "ministry_id" UUID NOT NULL,
    "role_name" VARCHAR(120),
    "is_leader" BOOLEAN NOT NULL DEFAULT false,
    "joined_at" DATE,
    "left_at" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_ministries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_timeline_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "meta" JSONB,
    "created_by_id" UUID,
    "created_by_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_timeline_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_field_definitions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "key" VARCHAR(64) NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "type" "MemberFieldType" NOT NULL,
    "options" JSONB,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_field_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_field_values" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "field_id" UUID NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "member_field_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_consents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "purpose" "MemberConsentPurpose" NOT NULL,
    "term_version" VARCHAR(32) NOT NULL,
    "term_text" TEXT NOT NULL,
    "method" VARCHAR(32) NOT NULL,
    "document_key" VARCHAR(512),
    "granted_at" TIMESTAMP(3) NOT NULL,
    "collected_by_id" UUID,
    "collected_by" VARCHAR(255),
    "revoked_at" TIMESTAMP(3),
    "revoked_reason" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_face_profiles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "consent_id" UUID NOT NULL,
    "model_name" VARCHAR(64) NOT NULL,
    "model_version" VARCHAR(32) NOT NULL,
    "embedding_dim" INTEGER NOT NULL,
    "embedding_enc" TEXT NOT NULL,
    "enrolled_by_id" UUID,
    "enrolled_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_face_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_face_samples" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "face_profile_id" UUID NOT NULL,
    "photo_key" VARCHAR(512) NOT NULL,
    "embedding_enc" TEXT NOT NULL,
    "quality" DOUBLE PRECISION,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_face_samples_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_import_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "created_rows" INTEGER NOT NULL DEFAULT 0,
    "updated_rows" INTEGER NOT NULL DEFAULT 0,
    "skipped_rows" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB,
    "created_by_id" UUID,
    "created_by_name" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "member_import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_duplicate_candidates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_a_id" UUID NOT NULL,
    "member_b_id" UUID NOT NULL,
    "score" INTEGER NOT NULL,
    "reason" VARCHAR(255) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_duplicate_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_link_suggestions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "source_type" VARCHAR(32) NOT NULL,
    "source_id" UUID NOT NULL,
    "match_by" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_link_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_consent_terms" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "purpose" "MemberConsentPurpose" NOT NULL,
    "version" VARCHAR(32) NOT NULL,
    "text" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_consent_terms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "members_tenant_id_idx" ON "members"("tenant_id");

-- CreateIndex
CREATE INDEX "members_tenant_id_status_idx" ON "members"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "members_tenant_id_full_name_idx" ON "members"("tenant_id", "full_name");

-- CreateIndex
CREATE INDEX "members_tenant_id_branch_id_idx" ON "members"("tenant_id", "branch_id");

-- CreateIndex
CREATE INDEX "members_tenant_id_legacy_user_id_idx" ON "members"("tenant_id", "legacy_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "members_tenant_id_cpf_key" ON "members"("tenant_id", "cpf");

-- CreateIndex
CREATE UNIQUE INDEX "members_tenant_id_registration_number_key" ON "members"("tenant_id", "registration_number");

-- CreateIndex
CREATE INDEX "member_titles_tenant_id_idx" ON "member_titles"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_titles_tenant_id_name_key" ON "member_titles"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "member_relationships_tenant_id_idx" ON "member_relationships"("tenant_id");

-- CreateIndex
CREATE INDEX "member_relationships_member_id_idx" ON "member_relationships"("member_id");

-- CreateIndex
CREATE INDEX "member_relationships_related_member_id_idx" ON "member_relationships"("related_member_id");

-- CreateIndex
CREATE INDEX "member_ministries_tenant_id_idx" ON "member_ministries"("tenant_id");

-- CreateIndex
CREATE INDEX "member_ministries_ministry_id_idx" ON "member_ministries"("ministry_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_ministries_member_id_ministry_id_key" ON "member_ministries"("member_id", "ministry_id");

-- CreateIndex
CREATE INDEX "member_timeline_events_tenant_id_idx" ON "member_timeline_events"("tenant_id");

-- CreateIndex
CREATE INDEX "member_timeline_events_member_id_occurred_at_idx" ON "member_timeline_events"("member_id", "occurred_at");

-- CreateIndex
CREATE INDEX "member_field_definitions_tenant_id_idx" ON "member_field_definitions"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_field_definitions_tenant_id_key_key" ON "member_field_definitions"("tenant_id", "key");

-- CreateIndex
CREATE INDEX "member_field_values_tenant_id_idx" ON "member_field_values"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_field_values_member_id_field_id_key" ON "member_field_values"("member_id", "field_id");

-- CreateIndex
CREATE INDEX "member_consents_tenant_id_idx" ON "member_consents"("tenant_id");

-- CreateIndex
CREATE INDEX "member_consents_member_id_purpose_idx" ON "member_consents"("member_id", "purpose");

-- CreateIndex
CREATE UNIQUE INDEX "member_face_profiles_member_id_key" ON "member_face_profiles"("member_id");

-- CreateIndex
CREATE INDEX "member_face_profiles_tenant_id_idx" ON "member_face_profiles"("tenant_id");

-- CreateIndex
CREATE INDEX "member_face_samples_tenant_id_idx" ON "member_face_samples"("tenant_id");

-- CreateIndex
CREATE INDEX "member_face_samples_face_profile_id_idx" ON "member_face_samples"("face_profile_id");

-- CreateIndex
CREATE INDEX "member_import_jobs_tenant_id_idx" ON "member_import_jobs"("tenant_id");

-- CreateIndex
CREATE INDEX "member_duplicate_candidates_tenant_id_status_idx" ON "member_duplicate_candidates"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "member_duplicate_candidates_member_a_id_member_b_id_key" ON "member_duplicate_candidates"("member_a_id", "member_b_id");

-- CreateIndex
CREATE INDEX "member_link_suggestions_tenant_id_status_idx" ON "member_link_suggestions"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "member_link_suggestions_member_id_source_type_source_id_key" ON "member_link_suggestions"("member_id", "source_type", "source_id");

-- CreateIndex
CREATE INDEX "member_consent_terms_tenant_id_idx" ON "member_consent_terms"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_consent_terms_tenant_id_purpose_key" ON "member_consent_terms"("tenant_id", "purpose");

-- CreateIndex
CREATE UNIQUE INDEX "admin_users_member_id_key" ON "admin_users"("member_id");

-- CreateIndex
CREATE INDEX "event_registrations_member_id_idx" ON "event_registrations"("member_id");

-- AddForeignKey
ALTER TABLE "event_registrations" ADD CONSTRAINT "event_registrations_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_payer_profiles" ADD CONSTRAINT "financial_payer_profiles_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "church_branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "member_titles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_titles" ADD CONSTRAINT "member_titles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_relationships" ADD CONSTRAINT "member_relationships_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_relationships" ADD CONSTRAINT "member_relationships_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_relationships" ADD CONSTRAINT "member_relationships_related_member_id_fkey" FOREIGN KEY ("related_member_id") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_ministries" ADD CONSTRAINT "member_ministries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_ministries" ADD CONSTRAINT "member_ministries_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_ministries" ADD CONSTRAINT "member_ministries_ministry_id_fkey" FOREIGN KEY ("ministry_id") REFERENCES "ministries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_timeline_events" ADD CONSTRAINT "member_timeline_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_timeline_events" ADD CONSTRAINT "member_timeline_events_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_field_definitions" ADD CONSTRAINT "member_field_definitions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_field_values" ADD CONSTRAINT "member_field_values_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_field_values" ADD CONSTRAINT "member_field_values_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_field_values" ADD CONSTRAINT "member_field_values_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "member_field_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_consents" ADD CONSTRAINT "member_consents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_consents" ADD CONSTRAINT "member_consents_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_face_profiles" ADD CONSTRAINT "member_face_profiles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_face_profiles" ADD CONSTRAINT "member_face_profiles_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_face_profiles" ADD CONSTRAINT "member_face_profiles_consent_id_fkey" FOREIGN KEY ("consent_id") REFERENCES "member_consents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_face_samples" ADD CONSTRAINT "member_face_samples_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_face_samples" ADD CONSTRAINT "member_face_samples_face_profile_id_fkey" FOREIGN KEY ("face_profile_id") REFERENCES "member_face_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_import_jobs" ADD CONSTRAINT "member_import_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_duplicate_candidates" ADD CONSTRAINT "member_duplicate_candidates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_link_suggestions" ADD CONSTRAINT "member_link_suggestions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_link_suggestions" ADD CONSTRAINT "member_link_suggestions_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_consent_terms" ADD CONSTRAINT "member_consent_terms_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

