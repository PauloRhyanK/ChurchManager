export interface DefaultCategoryNode {
  key: string;
  name: string;
  children?: { key: string; name: string }[];
}

/** Plano de contas padrão de igreja. `key` vira `systemKey` (estável, usado por outros fluxos). */
export const DEFAULT_INCOME: DefaultCategoryNode[] = [
  { key: 'income.tithes', name: 'Dízimos' },
  {
    key: 'income.offerings',
    name: 'Ofertas',
    children: [
      { key: 'income.offerings.worship', name: 'Ofertas de culto' },
      { key: 'income.offerings.special', name: 'Ofertas especiais' },
      { key: 'income.offerings.cells', name: 'Ofertas de células' },
    ],
  },
  { key: 'income.missions', name: 'Missões' },
  { key: 'income.campaigns', name: 'Campanhas' },
  { key: 'income.events', name: 'Eventos' },
  { key: 'income.donations', name: 'Doações' },
  { key: 'income.store', name: 'Cantina e livraria' },
  { key: 'income.yield', name: 'Rendimentos financeiros' },
  { key: 'income.other', name: 'Outras receitas' },
];

export const DEFAULT_EXPENSE: DefaultCategoryNode[] = [
  {
    key: 'expense.personnel',
    name: 'Pessoal',
    children: [
      { key: 'expense.personnel.pastoral', name: 'Sustento pastoral' },
      { key: 'expense.personnel.salaries', name: 'Salários' },
      { key: 'expense.personnel.charges', name: 'Encargos' },
      { key: 'expense.personnel.allowance', name: 'Ajuda de custo' },
    ],
  },
  {
    key: 'expense.occupancy',
    name: 'Ocupação',
    children: [
      { key: 'expense.occupancy.rent', name: 'Aluguel' },
      { key: 'expense.occupancy.condo', name: 'Condomínio' },
      { key: 'expense.occupancy.iptu', name: 'IPTU' },
      { key: 'expense.occupancy.water', name: 'Água' },
      { key: 'expense.occupancy.energy', name: 'Energia' },
      { key: 'expense.occupancy.internet', name: 'Internet e telefone' },
      { key: 'expense.occupancy.maintenance', name: 'Manutenção' },
      { key: 'expense.occupancy.cleaning', name: 'Limpeza' },
      { key: 'expense.occupancy.security', name: 'Segurança' },
    ],
  },
  {
    key: 'expense.ministries',
    name: 'Ministérios',
    children: [
      { key: 'expense.ministries.worship', name: 'Louvor e mídia' },
      { key: 'expense.ministries.children', name: 'Infantil' },
      { key: 'expense.ministries.youth', name: 'Jovens' },
      { key: 'expense.ministries.social', name: 'Ação social' },
      { key: 'expense.ministries.missions', name: 'Missões e evangelismo' },
      { key: 'expense.ministries.teaching', name: 'Ensino' },
    ],
  },
  { key: 'expense.events', name: 'Eventos' },
  {
    key: 'expense.admin',
    name: 'Administrativas',
    children: [
      { key: 'expense.admin.office', name: 'Material de escritório' },
      { key: 'expense.admin.accounting', name: 'Contabilidade e jurídico' },
      { key: 'expense.admin.systems', name: 'Sistemas e assinaturas' },
      { key: 'expense.fees', name: 'Tarifas bancárias e taxas de pagamento' },
      { key: 'expense.admin.taxes', name: 'Impostos' },
    ],
  },
  {
    key: 'expense.assets',
    name: 'Equipamentos e investimentos',
    children: [
      { key: 'expense.assets.sound', name: 'Som e instrumentos' },
      { key: 'expense.assets.media', name: 'Mídia e projeção' },
      { key: 'expense.assets.furniture', name: 'Móveis' },
      { key: 'expense.assets.works', name: 'Obras' },
    ],
  },
  {
    key: 'expense.transfers',
    name: 'Repasses',
    children: [
      { key: 'expense.remittance', name: 'Convenção ou sede' },
      { key: 'expense.transfers.missions', name: 'Ofertas missionárias enviadas' },
    ],
  },
  { key: 'expense.other', name: 'Outras despesas' },
];
