import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl as presign } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import {
  IMAGE_TOO_LARGE_MESSAGE,
  MAX_IMAGE_BYTES,
  detectImageType,
  redactR2Credentials,
} from './storage.service';

export const PRIVATE_STORAGE_UNAVAILABLE_MESSAGE = 'Armazenamento privado não configurado.';

export const MAX_PRIVATE_PDF_BYTES = 10 * 1024 * 1024;
export const PDF_TOO_LARGE_MESSAGE = 'O PDF excede o limite de 10 MB.';

/** Validade padrão e máxima da URL assinada, em segundos. */
export const DEFAULT_SIGNED_URL_SECONDS = 300;
export const MAX_SIGNED_URL_SECONDS = 3600;

/** Validade da URL de envio (inteiro ou parte): 1 hora. */
const UPLOAD_URL_SECONDS = 3600;
/** Validade da URL de download com `attachment`: 5 minutos. */
const DOWNLOAD_URL_SECONDS = 300;

/** Tipos que o storage privado aceita em `uploadPrivateFile`. */
export type PrivateFileType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

export const PRIVATE_IMAGE_TYPES: readonly PrivateFileType[] = ['image/jpeg', 'image/png', 'image/webp'];
export const PRIVATE_PDF_TYPES: readonly PrivateFileType[] = ['application/pdf'];
export const PRIVATE_IMAGE_AND_PDF_TYPES: readonly PrivateFileType[] = [
  ...PRIVATE_IMAGE_TYPES,
  ...PRIVATE_PDF_TYPES,
];

const TYPE_INFO: Record<PrivateFileType, { ext: string; label: string; maxBytes: number; tooLarge: string }> = {
  'image/jpeg': { ext: 'jpg', label: 'JPEG', maxBytes: MAX_IMAGE_BYTES, tooLarge: IMAGE_TOO_LARGE_MESSAGE },
  'image/png': { ext: 'png', label: 'PNG', maxBytes: MAX_IMAGE_BYTES, tooLarge: IMAGE_TOO_LARGE_MESSAGE },
  'image/webp': { ext: 'webp', label: 'WebP', maxBytes: MAX_IMAGE_BYTES, tooLarge: IMAGE_TOO_LARGE_MESSAGE },
  'application/pdf': { ext: 'pdf', label: 'PDF', maxBytes: MAX_PRIVATE_PDF_BYTES, tooLarge: PDF_TOO_LARGE_MESSAGE },
};

/** Detecta JPEG, PNG, WebP e PDF pela assinatura dos primeiros bytes (nunca pelo nome nem pelo mimetype do cliente). */
export function detectPrivateFileType(buf: Buffer): PrivateFileType | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    return 'application/pdf';
  }
  const image = detectImageType(buf);
  if (image && image.mime in TYPE_INFO) return image.mime as PrivateFileType;
  return null;
}

/** `true` se a chave pertence ao tenant. Confira antes de assinar ou apagar uma chave que não veio do banco. */
export function privateKeyBelongsToTenant(key: string, tenantId: string): boolean {
  return key.startsWith(`tenants/${tenantId}/`) && !key.split('/').includes('..');
}

export interface PutPrivateObjectInput {
  tenantId: string;
  /** Pasta dentro do tenant, em segmentos `[A-Za-z0-9_-]` separados por `/` (ex.: `members/photos`). */
  folder: string;
  body: Buffer;
  contentType: string;
  /** Extensão sem ponto (ex.: `jpg`). */
  ext: string;
  /** Chave já reservada com `privateKeyFor`. */
  key?: string;
}

export interface CreateUploadInput {
  tenantId: string;
  folder: string;
  ext: string;
  contentType: string;
  /**
   * Só em `createUploadUrl`: tamanho exato em bytes. Entra como `ContentLength` no `PUT` e o
   * presigner assina o header `content-length`: o envio com outro tamanho é recusado pelo R2.
   */
  contentLength?: number;
}

export interface UploadedPart {
  number: number;
  etag: string;
  sizeBytes: number;
}

export interface UploadPrivateFileInput {
  tenantId: string;
  folder: string;
  /** Conteúdo recebido (`file?.buffer` do multer). */
  body: Buffer | undefined;
  /** Tipos aceitos nesta rota: `PRIVATE_IMAGE_TYPES`, `PRIVATE_PDF_TYPES` ou `PRIVATE_IMAGE_AND_PDF_TYPES`. */
  accept: readonly PrivateFileType[];
}

export interface UploadedPrivateFile {
  key: string;
  contentType: PrivateFileType;
  sizeBytes: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FOLDER_RE = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/;
const EXT_RE = /^[a-z0-9]{1,8}$/;

const REQUIRED_ENV = ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_PRIVATE_BUCKET_NAME'] as const;

/**
 * Arquivos privados (foto de membro, comprovante, dado facial) num segundo bucket do R2, sem acesso público.
 * O banco guarda sempre a chave; a leitura é por URL assinada de vida curta (`getSignedUrl`).
 * Usa o mesmo endpoint e as mesmas credenciais do bucket público; só o bucket muda (`R2_PRIVATE_BUCKET_NAME`).
 * Sem a variável, toda operação responde 503 e a API sobe normalmente.
 */
@Injectable()
export class PrivateStorageService {
  private readonly logger = new Logger(PrivateStorageService.name);
  /** Criado no primeiro uso, depois de conferida a configuração. */
  private s3Client: S3Client | null = null;

  /** `true` quando o bucket privado está configurado e é diferente do público. */
  isConfigured(): boolean {
    return this.configProblem() === null;
  }

  /** Chave nova, para quem precisa registrá-la no banco antes de enviar o objeto. */
  privateKeyFor(input: Pick<PutPrivateObjectInput, 'tenantId' | 'folder' | 'ext'>): string {
    return buildPrivateKey(input.tenantId, input.folder, input.ext);
  }

  /** Grava um objeto já validado. Chave: `tenants/<tenantId>/<folder>/<uuid>.<ext>`, ou a de `privateKeyFor`. */
  async putPrivateObject(input: PutPrivateObjectInput): Promise<{ key: string }> {
    const bucket = this.requireBucket();
    const key = input.key ?? this.privateKeyFor(input);
    if (!key.startsWith(`tenants/${input.tenantId}/${input.folder}/`)) throw new Error('Chave de arquivo privado inválida.');
    try {
      await this.client().send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: input.body,
          ContentType: input.contentType,
        }),
      );
    } catch (error) {
      this.logFailure('upload', error);
      throw new InternalServerErrorException('Não foi possível enviar o arquivo. Tente novamente em instantes.');
    }
    this.logger.log(`Arquivo privado enviado: ${key}`);
    return { key };
  }

  /**
   * Valida o arquivo pelos bytes e grava no bucket privado.
   * Imagem (JPEG, PNG, WebP) até 5 MB; PDF até 10 MB. Só passam os tipos de `accept`.
   */
  async uploadPrivateFile(input: UploadPrivateFileInput): Promise<UploadedPrivateFile> {
    // Sem configuração a resposta é 503, mesmo que o arquivo também seja inválido.
    this.requireBucket();
    const { body, accept } = input;
    if (!body || body.length === 0) {
      throw new BadRequestException('Arquivo não enviado.');
    }
    const type = detectPrivateFileType(body);
    if (!type || !accept.includes(type)) {
      throw new BadRequestException(`Formato não aceito. Envie ${describeAccepted(accept)}.`);
    }
    const info = TYPE_INFO[type];
    if (body.length > info.maxBytes) {
      throw new PayloadTooLargeException(info.tooLarge);
    }
    const { key } = await this.putPrivateObject({
      tenantId: input.tenantId,
      folder: input.folder,
      body,
      contentType: type,
      ext: info.ext,
    });
    return { key, contentType: type, sizeBytes: body.length };
  }

  /**
   * URL assinada de leitura (GET). A assinatura é local: não confere se o objeto existe.
   * `expiresInSeconds` fica entre 1 e `MAX_SIGNED_URL_SECONDS` (1 h).
   */
  async getSignedUrl(
    key: string,
    expiresInSeconds = DEFAULT_SIGNED_URL_SECONDS,
    contentType?: string,
  ): Promise<string> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    const expiresIn = Math.min(
      MAX_SIGNED_URL_SECONDS,
      Math.max(1, Math.trunc(Number.isFinite(expiresInSeconds) ? expiresInSeconds : DEFAULT_SIGNED_URL_SECONDS)),
    );
    try {
      return await presign(
        this.client(),
        new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentType: contentType }),
        { expiresIn },
      );
    } catch (error) {
      this.logFailure('assinatura de URL', error);
      throw new InternalServerErrorException('Não foi possível gerar o link do arquivo.');
    }
  }

  /**
   * Remove o objeto. Ao contrário do bucket público, a falha é propagada (500): quem apaga dado
   * pessoal precisa saber que não apagou. Chave inexistente não é erro para o R2.
   */
  async deletePrivateObject(key: string): Promise<void> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    try {
      await this.client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    } catch (error) {
      this.logFailure('exclusão', error);
      throw new InternalServerErrorException('Não foi possível remover o arquivo. Tente novamente em instantes.');
    }
    this.logger.log(`Arquivo privado removido: ${key}`);
  }

  /** URL assinada de `PUT` (1 hora) para o navegador enviar direto ao bucket. Devolve a chave a gravar no banco. */
  async createUploadUrl(input: CreateUploadInput): Promise<{ key: string; url: string }> {
    const bucket = this.requireBucket();
    const key = buildPrivateKey(input.tenantId, input.folder, input.ext);
    try {
      const url = await presign(
        this.client(),
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          ContentType: input.contentType,
          ...(input.contentLength !== undefined ? { ContentLength: input.contentLength } : {}),
        }),
        { expiresIn: UPLOAD_URL_SECONDS },
      );
      return { key, url };
    } catch (error) {
      this.logFailure('URL de envio', error);
      throw new InternalServerErrorException('Não foi possível preparar o envio do arquivo.');
    }
  }

  /** Abre um envio em partes. */
  async createMultipartUpload(input: CreateUploadInput): Promise<{ key: string; uploadId: string }> {
    const bucket = this.requireBucket();
    const key = buildPrivateKey(input.tenantId, input.folder, input.ext);
    try {
      const out = await this.client().send(
        new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: input.contentType }),
      );
      if (!out.UploadId) throw new Error('R2 não devolveu UploadId');
      return { key, uploadId: out.UploadId };
    } catch (error) {
      this.logFailure('início do envio em partes', error);
      throw new InternalServerErrorException('Não foi possível preparar o envio do arquivo.');
    }
  }

  /** URL assinada (1 hora) para enviar uma parte. */
  async signUploadPart(key: string, uploadId: string, partNumber: number): Promise<string> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    try {
      return await presign(
        this.client(),
        new UploadPartCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }),
        { expiresIn: UPLOAD_URL_SECONDS },
      );
    } catch (error) {
      this.logFailure('URL de parte', error);
      throw new InternalServerErrorException('Não foi possível preparar o envio do arquivo.');
    }
  }

  /** Partes já recebidas, em ordem de número. Segue as páginas do R2 até acabar. */
  async listUploadedParts(key: string, uploadId: string): Promise<UploadedPart[]> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    const parts: UploadedPart[] = [];
    try {
      let marker: string | undefined;
      for (;;) {
        const out = await this.client().send(
          new ListPartsCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumberMarker: marker }),
        );
        for (const p of out.Parts ?? []) {
          parts.push({ number: p.PartNumber as number, etag: stripQuotes(p.ETag) ?? '', sizeBytes: p.Size ?? 0 });
        }
        if (!out.IsTruncated || !out.NextPartNumberMarker) break;
        marker = out.NextPartNumberMarker;
      }
    } catch (error) {
      this.logFailure('listagem de partes', error);
      throw new InternalServerErrorException('Não foi possível conferir o envio do arquivo.');
    }
    return parts.sort((a, b) => a.number - b.number);
  }

  /** Junta as partes no objeto final. */
  async completeMultipartUpload(key: string, uploadId: string, parts: { number: number; etag: string }[]): Promise<void> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    try {
      await this.client().send(
        new CompleteMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.number, ETag: `"${stripQuotes(p.etag)}"` })) },
        }),
      );
    } catch (error) {
      this.logFailure('conclusão do envio em partes', error);
      throw new InternalServerErrorException('Não foi possível concluir o envio do arquivo.');
    }
  }

  /** Descarta um envio em partes e as partes já gravadas. Envio que já não existe (concluído ou abortado) não é erro. */
  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    try {
      await this.client().send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }));
    } catch (error) {
      if (isNotFound(error, 'NoSuchUpload')) return;
      this.logFailure('cancelamento do envio em partes', error);
      throw new InternalServerErrorException('Não foi possível cancelar o envio do arquivo.');
    }
  }

  /** Tamanho, tipo e etag (sem aspas) reais do objeto; `null` se não existe. */
  async headPrivateObject(
    key: string,
  ): Promise<{ sizeBytes: number; contentType: string | null; etag: string | null } | null> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    try {
      const out = await this.client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return { sizeBytes: out.ContentLength ?? 0, contentType: out.ContentType ?? null, etag: stripQuotes(out.ETag) };
    } catch (error) {
      if (isNotFound(error)) return null;
      this.logFailure('consulta do objeto', error);
      throw new InternalServerErrorException('Não foi possível ler o arquivo.');
    }
  }

  /**
   * Copia o objeto para uma chave nova, só se ele ainda tem o `etag` conferido. `null` se foi trocado
   * ou não existe mais. Serve para tirar o arquivo do alcance de uma URL de envio que ainda vale.
   */
  async copyPrivateObject(input: {
    fromKey: string;
    etag: string;
    tenantId: string;
    folder: string;
    ext: string;
  }): Promise<{ key: string } | null> {
    const bucket = this.requireBucket();
    assertPrivateKey(input.fromKey);
    const key = buildPrivateKey(input.tenantId, input.folder, input.ext);
    try {
      await this.client().send(
        new CopyObjectCommand({
          Bucket: bucket,
          Key: key,
          CopySource: `${bucket}/${input.fromKey}`,
          CopySourceIfMatch: `"${stripQuotes(input.etag)}"`,
        }),
      );
      return { key };
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
      if (isNotFound(error) || status === 412) return null;
      this.logFailure('cópia do objeto', error);
      throw new InternalServerErrorException('Não foi possível conferir o envio do arquivo.');
    }
  }

  /** Conteúdo do objeto (inteiro ou só o trecho `range`, inclusivo); `null` se não existe. */
  async getPrivateObject(key: string, range?: { start: number; end: number }): Promise<Buffer | null> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    try {
      const out = await this.client().send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
        }),
      );
      if (!out.Body) return null;
      return Buffer.from(await out.Body.transformToByteArray());
    } catch (error) {
      if (isNotFound(error)) return null;
      this.logFailure('leitura do objeto', error);
      throw new InternalServerErrorException('Não foi possível ler o arquivo.');
    }
  }

  /**
   * URL de leitura que não muda dentro da mesma janela (1 h por padrão), para o navegador reaproveitar o cache.
   * Assina com a data no início da janela e validade de duas janelas.
   */
  async getStableSignedUrl(key: string, windowSeconds = 3600): Promise<string> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    const windowMs = Math.max(1, Math.trunc(windowSeconds)) * 1000;
    const signingDate = new Date(Math.floor(Date.now() / windowMs) * windowMs);
    try {
      return await presign(this.client(), new GetObjectCommand({ Bucket: bucket, Key: key }), {
        expiresIn: (windowMs / 1000) * 2,
        signingDate,
      });
    } catch (error) {
      this.logFailure('assinatura de URL estável', error);
      throw new InternalServerErrorException('Não foi possível gerar o link do arquivo.');
    }
  }

  /** URL de leitura por 5 minutos que força o download com o nome `fileName` (e o tipo, se informado). */
  async getDownloadUrl(key: string, fileName: string, contentType?: string): Promise<string> {
    const bucket = this.requireBucket();
    assertPrivateKey(key);
    try {
      return await presign(
        this.client(),
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ResponseContentDisposition: contentDisposition(fileName),
          ResponseContentType: contentType,
        }),
        { expiresIn: DOWNLOAD_URL_SECONDS },
      );
    } catch (error) {
      this.logFailure('assinatura de URL de download', error);
      throw new InternalServerErrorException('Não foi possível gerar o link do arquivo.');
    }
  }

  private client(): S3Client {
    if (!this.s3Client) {
      this.s3Client = new S3Client({
        region: 'auto', // O R2 exige que a região seja sempre 'auto'
        // SDKs recentes enviam checksums por padrão, que o R2 pode recusar.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        endpoint: process.env.R2_ENDPOINT,
        credentials: {
          accessKeyId: process.env.R2_ACCESS_KEY_ID as string,
          secretAccessKey: process.env.R2_SECRET_ACCESS_KEY as string,
        },
      });
    }
    return this.s3Client;
  }

  /** Motivo de o storage privado não poder ser usado, ou `null` se está tudo certo. Só vai para o log. */
  private configProblem(): string | null {
    const missing = REQUIRED_ENV.filter((name) => !process.env[name]?.trim());
    if (missing.length > 0) return `Variáveis ausentes: ${missing.join(', ')}`;
    if (process.env.R2_PRIVATE_BUCKET_NAME?.trim() === process.env.R2_BUCKET_NAME?.trim()) {
      return 'R2_PRIVATE_BUCKET_NAME aponta para o mesmo bucket de R2_BUCKET_NAME, que é público';
    }
    return null;
  }

  private requireBucket(): string {
    const problem = this.configProblem();
    if (problem) {
      this.logger.error(`Armazenamento privado sem configuração. ${problem}`);
      throw new ServiceUnavailableException(PRIVATE_STORAGE_UNAVAILABLE_MESSAGE);
    }
    return (process.env.R2_PRIVATE_BUCKET_NAME as string).trim();
  }

  /** Detalhes internos (bucket, endpoint, causa) só vão para o log do servidor. */
  private logFailure(operation: string, error: unknown): void {
    const e = error as {
      name?: string;
      code?: string;
      message?: string;
      cause?: { code?: string };
      $metadata?: { httpStatusCode?: number; requestId?: string };
    };
    this.logger.error(
      `Falha no storage privado (${operation}): ${JSON.stringify({
        code: e?.name ?? e?.code ?? 'desconhecido',
        message: redactR2Credentials(e?.message ?? '').slice(0, 300),
        cause: e?.cause?.code,
        httpStatus: e?.$metadata?.httpStatusCode,
        requestId: e?.$metadata?.requestId,
      })}`,
    );
  }
}

/** Monta `tenants/<tenantId>/<folder>/<uuid>.<ext>`. Entrada fora do formato é erro de programação (500). */
function buildPrivateKey(tenantId: string, folder: string, ext: string): string {
  const cleanExt = ext.replace(/^\./, '').toLowerCase();
  if (!UUID_RE.test(tenantId) || !FOLDER_RE.test(folder) || !EXT_RE.test(cleanExt)) {
    throw new Error('Chave de arquivo privado inválida: confira tenantId, folder e ext.');
  }
  return `tenants/${tenantId}/${folder}/${randomUUID()}.${cleanExt}`;
}

function assertPrivateKey(key: string): void {
  if (typeof key !== 'string' || !key.startsWith('tenants/') || key.split('/').includes('..')) {
    throw new Error('Chave de arquivo privado inválida.');
  }
}

function stripQuotes(etag: string | undefined): string | null {
  return etag === undefined ? null : etag.replace(/^"|"$/g, '');
}

/** `true` se o R2 respondeu "não encontrado" (404, `NoSuchKey`, `NotFound` ou um dos nomes extras). */
function isNotFound(error: unknown, ...extraNames: string[]): boolean {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e?.$metadata?.httpStatusCode === 404 ||
    e?.name === 'NoSuchKey' ||
    e?.name === 'NotFound' ||
    (e?.name !== undefined && extraNames.includes(e.name))
  );
}

/** `attachment` com nome ASCII seguro (sem aspas, barra nem controle) e o nome real em `filename*`. */
function contentDisposition(fileName: string): string {
  const clean = fileName.replace(/[\u0000-\u001f\u007f]/g, '');
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

function describeAccepted(accept: readonly PrivateFileType[]): string {
  const images = accept.filter((t) => t !== 'application/pdf').map((t) => TYPE_INFO[t].label);
  const parts: string[] = [];
  if (images.length > 0) parts.push(`uma imagem ${joinOr(images)}`);
  if (accept.includes('application/pdf')) parts.push('um PDF');
  return parts.join(' ou ');
}

function joinOr(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ou ${items[items.length - 1]}`;
}
