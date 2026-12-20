/**
 * Rótulos em pt-BR dos campos de Células nas mensagens de validação da API
 * ("cpf should not be empty" → "CPF é obrigatório."). A chave é o nome do campo no DTO.
 * `lib/api.ts` junta os rótulos de todos os módulos; nomes comuns (name, email, phone...)
 * já estão lá e não precisam ser repetidos.
 */
export const cellsFieldLabels: Record<string, string> = {
  weekday: "Dia da semana",
  startsAt: "Início",
  endsAt: "Fim",
  frequency: "Frequência",
  nodeId: "Rede ou supervisão",
  typeId: "Nível",
  parentId: "Item superior",
  leaderMemberIds: "Responsáveis",
  speakerMemberId: "Ministrante",
  lessonId: "Lição",
  otherTopic: "Tema",
  godPresence: "Presença de Deus",
  happenings: "Acontecimentos",
  decisionsCount: "Decisões por Cristo",
  offeringCents: "Oferta",
  presentMemberIds: "Presença",
  visitorMemberIds: "Visitantes",
  newVisitors: "Visitantes novos",
  linkUrl: "Link",
  title: "Título",
};
