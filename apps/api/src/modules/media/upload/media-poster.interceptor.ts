import { CallHandler, ExecutionContext, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MEDIA_POSTER_MAX_BYTES, MEDIA_POSTER_TOO_LARGE_MESSAGE } from './media-upload.service';

const MulterFile: Type<NestInterceptor> = FileInterceptor('file', {
  limits: { fileSize: MEDIA_POSTER_MAX_BYTES, files: 1 },
});

/**
 * Recebe o campo `file` (miniatura de vídeo) em memória, até 5 MB, com erro 413 em pt-BR.
 * O formato (JPEG, PNG ou WebP) é conferido pelos bytes em `MediaUploadService.poster`.
 */
export class MediaPosterInterceptor extends MulterFile {
  override async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await super.intercept(context, next);
    } catch (err) {
      if (err instanceof PayloadTooLargeException) {
        throw new PayloadTooLargeException(MEDIA_POSTER_TOO_LARGE_MESSAGE);
      }
      throw err;
    }
  }
}
