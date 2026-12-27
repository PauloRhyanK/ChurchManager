-- Escalas 2: a troca pode exigir aprovação do líder (configuração por igreja e por ministério).
ALTER TABLE "scale_settings" ADD COLUMN "swap_requires_approval" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "scale_ministry_settings" ADD COLUMN "swap_requires_approval" BOOLEAN;
