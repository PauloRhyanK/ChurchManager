import { existsSync } from 'fs';
import { join } from 'path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../../../prisma/prisma.module';
import { AuditModule } from '../../audit/audit.module';
import { MailModule } from '../../mail/mail.module';
import { StorageModule } from '../../storage/storage.module';
import { MediaModule } from '../media.module';

/**
 * Processo separado do worker de mídia (`media-worker.ts`), sem HTTP. Não importa o
 * `AppModule`: ele ligaria também o `WorshipSyncWorker` neste processo.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Mesmos arquivos do `app.module.ts`, relativos a `dist/modules/media/worker/`.
      envFilePath: [
        join(__dirname, '../../../../../../.env'),
        join(__dirname, '../../../../.env'),
      ].filter(existsSync),
    }),
    PrismaModule,
    StorageModule,
    MailModule,
    AuditModule,
    MediaModule,
  ],
})
export class MediaWorkerAppModule {}
