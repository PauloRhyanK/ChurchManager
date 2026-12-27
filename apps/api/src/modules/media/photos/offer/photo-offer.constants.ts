/** Números e textos fixos da oferta das fotos. O site recebe a faixa junto com o pacote e não guarda nenhum. */

/** Contribuição escolhida pelo membro, em centavos. A faixa é decisão do dono; passo e valor inicial, da especificação. */
export const PHOTO_OFFER = { minCents: 500, maxCents: 15000, stepCents: 100, defaultCents: 2000 } as const;
/** Pedido sem pagamento expira depois disto. */
export const PHOTO_ORDER_TTL_HOURS = 24;
/** Pacote liberado baixa por este prazo. */
export const PHOTO_DOWNLOAD_MONTHS = 12;
/** O arquivo único fica guardado por este prazo; depois, pedir de novo monta outro. */
export const PHOTO_ZIP_KEEP_DAYS = 7;
/** Cadastro recusado e não refeito some depois disto. */
export const PHOTO_REJECTED_ENROLLMENT_DAYS = 30;
/** `FinancialTransaction.type` da contribuição; a ponte do livro-caixa escolhe a categoria por ele. */
export const PHOTO_TX_TYPE = 'MEDIA_PHOTO_PACKAGE';
export const DEFAULT_CONTRIBUTION_TEXT = 'O valor vai para o ministério de mídia.';


export const JOB_PHOTO_NOTICE = 'SEND_PHOTO_NOTICE';
/** Apaga no Asaas a cobrança de um pedido cancelado ou vencido. */
export const JOB_CANCEL_PHOTO_CHARGE = 'CANCEL_PHOTO_CHARGE';
export const JOB_BUILD_PHOTO_ZIP = 'BUILD_PACKAGE_ZIP';
/** Apaga do storage um arquivo único que não vale mais. */
export const JOB_DROP_PHOTO_ZIP = 'DROP_PHOTO_ZIP';
export const PHOTO_ZIP_FOLDER = 'media/zip';

export function isValidOfferAmount(cents: unknown): cents is number {
  return (
    typeof cents === 'number' &&
    Number.isInteger(cents) &&
    cents >= PHOTO_OFFER.minCents &&
    cents <= PHOTO_OFFER.maxCents &&
    (cents - PHOTO_OFFER.minCents) % PHOTO_OFFER.stepCents === 0
  );
}
