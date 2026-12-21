-- Reconhecimento facial em uso: presença na inscrição do evento.
ALTER TABLE "event_registrations"
  ADD COLUMN "checked_in_at" TIMESTAMP(3),
  ADD COLUMN "checked_in_by_user_id" UUID,
  ADD COLUMN "checked_in_by_name" VARCHAR(255),
  ADD COLUMN "checked_in_via" VARCHAR(16);
CREATE INDEX "event_registrations_event_checked_in_idx" ON "event_registrations"("event_id", "checked_in_at");
