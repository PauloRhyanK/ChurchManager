-- AlterEnum
-- Sozinho nesta migração: o Postgres não deixa usar o valor novo na mesma transação.
ALTER TYPE "WorshipMomentKind" ADD VALUE 'PRESENTATION';
