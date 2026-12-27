-- Financeiro 6: categorias que formam a base do repasse para a sede (vazio = dízimos e ofertas).
ALTER TABLE "ledger_settings" ADD COLUMN "remittance_category_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
