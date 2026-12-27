/** Tipos das respostas da API do livro-caixa (`admin/tenants/me/ledger`). Datas são "AAAA-MM-DD"; dinheiro, centavos. */

export type LedgerAccountKind = "BANK" | "CASH" | "GATEWAY" | "INVESTMENT";
export type LedgerCategoryKind = "INCOME" | "EXPENSE";
export type LedgerEntryKind = "INCOME" | "EXPENSE" | "TRANSFER";
export type LedgerEntryStatus = "OPEN" | "PAID" | "CANCELED";
export type LedgerApprovalStatus = "NOT_REQUIRED" | "PENDING" | "APPROVED" | "REJECTED";
export type LedgerEntrySource = "MANUAL" | "RECURRENCE" | "TITHE" | "CASH_COUNT" | "ASAAS" | "EVENT" | "CELL" | "IMPORT";
export type LedgerPaymentMethod =
  | "CASH"
  | "PIX"
  | "CREDIT_CARD"
  | "DEBIT_CARD"
  | "BOLETO"
  | "BANK_TRANSFER"
  | "CHECK"
  | "OTHER";
export type LedgerCostCenterKind = "GENERAL" | "MINISTRY" | "BRANCH" | "EVENT" | "CELL" | "PROJECT";
export type LedgerRecurrenceFrequency =
  | "WEEKLY"
  | "BIWEEKLY"
  | "MONTHLY"
  | "BIMONTHLY"
  | "QUARTERLY"
  | "SEMIANNUAL"
  | "YEARLY";

export interface LedgerAccount {
  id: string;
  name: string;
  kind: LedgerAccountKind;
  branchId: string | null;
  bankName: string | null;
  agency: string | null;
  accountNumber: string | null;
  pixKey: string | null;
  openingBalanceCents: number;
  openingBalanceDate: string;
  isDefault: boolean;
  active: boolean;
  archived: boolean;
  sortOrder: number;
  balanceCents: number;
}

export interface LedgerCategoryNode {
  id: string;
  parentId: string | null;
  kind: LedgerCategoryKind;
  name: string;
  code: string | null;
  systemKey: string | null;
  active: boolean;
  archived: boolean;
  sortOrder: number;
  children: LedgerCategoryNode[];
}

export interface LedgerCostCenter {
  id: string;
  name: string;
  code: string | null;
  kind: LedgerCostCenterKind;
  branchId: string | null;
  ministryId: string | null;
  eventId: string | null;
  cellId: string | null;
  active: boolean;
  archived: boolean;
}

export interface LedgerContact {
  id: string;
  name: string;
  isCompany: boolean;
  document: string | null;
  email: string | null;
  phone: string | null;
  pixKey: string | null;
  memberId: string | null;
  notes: string | null;
  active: boolean;
  archived: boolean;
}

export interface LedgerLookups {
  accounts: LedgerAccount[];
  categories: LedgerCategoryNode[];
  costCenters: LedgerCostCenter[];
  paymentMethods: { value: LedgerPaymentMethod; label: string }[];
}

export interface LedgerSplit {
  costCenterId: string;
  costCenterName: string;
  amountCents: number;
}

export interface LedgerEntry {
  id: string;
  kind: LedgerEntryKind;
  status: LedgerEntryStatus;
  description: string;
  amountCents: number;
  interestCents: number;
  fineCents: number;
  discountCents: number;
  paidAmountCents: number | null;
  competenceDate: string;
  dueDate: string | null;
  paidAt: string | null;
  accountId: string;
  accountName: string;
  transferAccountId: string | null;
  transferAccountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  paymentMethod: LedgerPaymentMethod | null;
  contactId: string | null;
  contactName: string | null;
  memberId: string | null;
  branchId: string | null;
  documentNumber: string | null;
  notes: string | null;
  source: LedgerEntrySource;
  recurrenceId: string | null;
  installmentGroupId: string | null;
  installmentNumber: number | null;
  installmentTotal: number | null;
  approvalStatus: LedgerApprovalStatus;
  approvalNote: string | null;
  cancelReason: string | null;
  reconciled: boolean;
  attachmentCount: number;
  splits: LedgerSplit[];
  createdByName: string | null;
  createdAt: string;
}

export interface LedgerAttachment {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedByName: string | null;
  createdAt: string;
  url: string | null;
}

export interface LedgerEntryDetail extends LedgerEntry {
  attachments: LedgerAttachment[];
  history: { id: string; action: string; actorName: string | null; createdAt: string }[];
}

export interface LedgerEntriesSummary {
  receivedCents: number;
  paidCents: number;
  balanceCents: number;
  openIncomeCents: number;
  openExpenseCents: number;
}

export interface Paged<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export type LedgerEntriesPage = Paged<LedgerEntry> & { summary: LedgerEntriesSummary };

export interface LedgerStatementLine {
  entryId: string;
  date: string;
  description: string;
  kind: LedgerEntryKind;
  amountCents: number;
  balanceCents: number;
  counterpartAccountName: string | null;
  categoryName: string | null;
}

export interface LedgerStatement {
  account: { id: string; name: string };
  from: string;
  to: string;
  openingCents: number;
  closingCents: number;
  incomeCents: number;
  expenseCents: number;
  lines: LedgerStatementLine[];
}

export interface LedgerSettings {
  approvalThresholdCents: number | null;
  gatewayAccountId: string | null;
  cotasCategoryId: string | null;
  eventsCategoryId: string | null;
  titheCategoryId: string | null;
  offeringCategoryId: string | null;
  mediaPhotosCategoryId: string | null;
  remittancePercentBps: number | null;
}

export interface LedgerRecurrence {
  id: string;
  kind: LedgerEntryKind;
  description: string;
  amountCents: number;
  frequency: LedgerRecurrenceFrequency;
  startDate: string;
  endDate: string | null;
  generatedUntil: string | null;
  active: boolean;
  entryCount: number;
}

/** Uma linha do rateio por centro de custo, em centavos. */
export interface SplitRow {
  costCenterId: string;
  amountCents: number | null;
}
