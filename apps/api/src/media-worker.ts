import './instrument';
import dns from 'node:dns';
import { NestFactory } from '@nestjs/core';
import { MediaWorkerAppModule } from './modules/media/worker/media-worker-app.module';
import { MediaWorkerService } from './modules/media/worker/media-worker.service';

// Mesmo motivo do `main.ts`: VPS/Docker sem IPv6 de saída.
dns.setDefaultResultOrder('ipv4first');

/** Worker de mídia em processo próprio (produção): Nest sem HTTP, sem migration. */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(MediaWorkerAppModule);
  app.enableShutdownHooks();
  await app.get(MediaWorkerService).start();
}
void bootstrap();
