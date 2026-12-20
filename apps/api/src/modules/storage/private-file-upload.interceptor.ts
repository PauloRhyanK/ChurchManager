import {
  CallHandler,
  ExecutionContext,
  NestInterceptor,
  PayloadTooLargeException,
  Type,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_PRIVATE_PDF_BYTES } from './private-storage.service';

export const PRIVATE_FILE_TOO_LARGE_MESSAGE = 'O arquivo excede o limite de 10 MB.';

const MulterFile: Type<NestInterceptor> = FileInterceptor('file', {
  limits: { fileSize: MAX_PRIVATE_PDF_BYTES, files: 1 },
});

/**
 * Recebe o campo `file` para o storage privado, com o teto de 10 MB (o do PDF) e erro 413 em pt-BR.
 * O limite por tipo (imagem até 5 MB) é conferido depois, em `PrivateStorageService.uploadPrivateFile`.
 */
export class PrivateFileUploadInterceptor extends MulterFile {
  override async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await super.intercept(context, next);
    } catch (err) {
      if (err instanceof PayloadTooLargeException) {
        throw new PayloadTooLargeException(PRIVATE_FILE_TOO_LARGE_MESSAGE);
      }
      throw err;
    }
  }
}
