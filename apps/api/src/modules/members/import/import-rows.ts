import { isValidCpfDigits } from '../../../common/cpf';
import { parseDateOnly } from '../members.shared';

/** Campos importáveis (chave da coluna → rótulo e exemplo). Campos personalizados entram como `custom.<chave>`. */
export const IMPORT_FIELDS: { key: string; label: string; example: string }[] = [
  { key: 'fullName', label: 'Nome completo', example: 'Maria da Silva' },
  { key: 'socialName', label: 'Nome social', example: '' },
  { key: 'cpf', label: 'CPF', example: '123.456.789-09' },
  { key: 'rg', label: 'RG', example: '' },
  { key: 'birthDate', label: 'Data de nascimento', example: '15/03/1990' },
  { key: 'sex', label: 'Sexo', example: 'Feminino' },
  { key: 'maritalStatus', label: 'Estado civil', example: 'Casado(a)' },
  { key: 'weddingDate', label: 'Data de casamento', example: '' },
  { key: 'email', label: 'E-mail', example: 'maria@exemplo.com' },
  { key: 'phone', label: 'Telefone', example: '(11) 98888-7777' },
  { key: 'zipCode', label: 'CEP', example: '01001-000' },
  { key: 'street', label: 'Rua', example: '' },
  { key: 'streetNumber', label: 'Número', example: '' },
  { key: 'complement', label: 'Complemento', example: '' },
  { key: 'district', label: 'Bairro', example: '' },
  { key: 'city', label: 'Cidade', example: '' },
  { key: 'state', label: 'UF', example: 'SP' },
  { key: 'branch', label: 'Filial', example: '' },
  { key: 'title', label: 'Cargo', example: '' },
  { key: 'status', label: 'Situação', example: 'Membro' },
  { key: 'conversionDate', label: 'Data de conversão', example: '' },
  { key: 'waterBaptismDate', label: 'Batismo nas águas', example: '' },
  { key: 'waterBaptismChurch', label: 'Igreja do batismo', example: '' },
  { key: 'holySpiritBaptismDate', label: 'Batismo no Espírito Santo', example: '' },
  { key: 'membershipDate', label: 'Data de membresia', example: '' },
  { key: 'admissionType', label: 'Forma de admissão', example: 'Batismo' },
  { key: 'originChurch', label: 'Igreja de origem', example: '' },
  { key: 'occupation', label: 'Profissão', example: '' },
  { key: 'education', label: 'Escolaridade', example: '' },
  { key: 'howFoundChurch', label: 'Como conheceu a igreja', example: '' },
  { key: 'adminNotes', label: 'Observações restritas', example: '' },
];

export const IMPORT_FIELD_KEYS = new Set(IMPORT_FIELDS.map((f) => f.key));

const strip = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const mapOf = (entries: Record<string, string[]>) => {
  const m = new Map<string, string>();
  for (const [value, names] of Object.entries(entries)) {
    m.set(strip(value), value);
    for (const n of names) m.set(strip(n), value);
  }
  return m;
};

const SEX = mapOf({ MALE: ['masculino', 'm', 'homem'], FEMALE: ['feminino', 'f', 'mulher'] });
const MARITAL = mapOf({
  SINGLE: ['solteiro', 'solteira', 'solteiro(a)'],
  MARRIED: ['casado', 'casada', 'casado(a)'],
  STABLE_UNION: ['uniao estavel', 'união estável'],
  DIVORCED: ['divorciado', 'divorciada', 'divorciado(a)'],
  WIDOWED: ['viuvo', 'viúva', 'viuva', 'viúvo(a)', 'viuvo(a)'],
});
const STATUS = mapOf({
  VISITOR: ['visitante'],
  ATTENDEE: ['congregado', 'congregada'],
  MEMBER: ['membro', 'membra'],
  INACTIVE: ['inativo', 'inativa'],
  REMOVED: ['desligado', 'desligada'],
  DECEASED: ['falecido', 'falecida'],
});
const ADMISSION = mapOf({
  BAPTISM: ['batismo'],
  TRANSFER: ['transferencia', 'transferência'],
  ACCLAMATION: ['aclamacao', 'aclamação'],
  PROFESSION_OF_FAITH: ['profissao de fe', 'profissão de fé'],
  RECONCILIATION: ['reconciliacao', 'reconciliação'],
});

export const emptyish = (v: unknown) => v === undefined || v === null || String(v).trim() === '';

/** Aceita AAAA-MM-DD, DD/MM/AAAA e DD-MM-AAAA. Devolve `AAAA-MM-DD` ou lança com a mensagem da linha. */
export function parseImportDate(raw: string, label: string): string {
  const v = raw.trim();
  let iso: string | null = null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
  if (m) iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v))) {
    iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  if (!iso) throw new Error(`${label}: data inválida (“${v}”). Use DD/MM/AAAA.`);
  try {
    parseDateOnly(iso);
  } catch {
    throw new Error(`${label}: data inexistente (“${v}”).`);
  }
  return iso;
}

export function parseEnum(map: Map<string, string>, raw: string, label: string): string {
  const hit = map.get(strip(raw));
  if (!hit) throw new Error(`${label}: valor desconhecido (“${raw.trim()}”).`);
  return hit;
}

export const ENUMS = { SEX, MARITAL, STATUS, ADMISSION };
export const LABELS: Record<string, string> = Object.fromEntries(IMPORT_FIELDS.map((f) => [f.key, f.label]));

export function parseImportCpf(raw: string): string {
  const d = raw.replace(/\D/g, '');
  if (d.length !== 11 || !isValidCpfDigits(d)) throw new Error(`CPF inválido (“${raw.trim()}”).`);
  return d;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export { strip as stripAccents };
