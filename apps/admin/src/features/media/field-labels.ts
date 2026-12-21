/**
 * Rótulos em pt-BR dos campos da Mídia nas mensagens de validação da API. A chave é o nome do
 * campo no DTO. `lib/api.ts` junta os rótulos de todos os módulos.
 */
export const mediaFieldLabels: Record<string, string> = {
  fileName: "Nome do arquivo",
  contentType: "Tipo do arquivo",
  sizeBytes: "Tamanho",
  kind: "Tipo",
  collectionId: "Coleção",
};
