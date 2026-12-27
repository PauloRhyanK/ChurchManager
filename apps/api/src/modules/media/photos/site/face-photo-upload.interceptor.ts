import { CallHandler, ExecutionContext, NestInterceptor, PayloadTooLargeException, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

/** O site já manda a foto reduzida. */
export const MAX_FACE_PHOTO_BYTES = 2 * 1024 * 1024;

const MulterFile: Type<NestInterceptor> = FileInterceptor('file', { limits: { fileSize: MAX_FACE_PHOTO_BYTES, files: 1 } });

/** Recebe o campo `file` da foto do rosto, até 2 MB, com o 413 em pt-BR. */
export class FacePhotoUploadInterceptor extends MulterFile {
  override async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await super.intercept(context, next);
    } catch (err) {
      if (err instanceof PayloadTooLargeException) throw new PayloadTooLargeException('A foto excede o limite de 2 MB.');
      throw err;
    }
  }
}
