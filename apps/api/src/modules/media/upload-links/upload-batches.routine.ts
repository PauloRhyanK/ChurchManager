import { Injectable, type OnModuleInit } from '@nestjs/common';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
import { PublicUploadService } from './public-upload.service';

/** Fecha, a cada 15 minutos, os lotes que a pessoa deixou sem concluir. */
@Injectable()
export class UploadBatchesRoutine implements OnModuleInit {
  constructor(
    private readonly routines: MediaRoutineRegistry,
    private readonly publicUpload: PublicUploadService,
  ) {}

  onModuleInit(): void {
    this.routines.register('upload-batches.close-idle', 15, async () => {
      await this.publicUpload.closeIdleBatches();
    });
  }
}
