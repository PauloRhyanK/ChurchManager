/**
 * Rótulos em pt-BR dos campos de Pessoas nas mensagens de validação da API
 * ("cpf should not be empty" → "CPF é obrigatório."). A chave é o nome do campo no DTO.
 * `lib/api.ts` junta os rótulos de todos os módulos; nomes comuns (name, email, phone...)
 * já estão lá e não precisam ser repetidos.
 */
export const membersFieldLabels: Record<string, string> = {};
