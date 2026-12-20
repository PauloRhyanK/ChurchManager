import Anthropic from '@anthropic-ai/sdk';
import { Logger, Module } from '@nestjs/common';
import { ANTHROPIC_CLIENT_OPTIONS } from '../sermons/ai/anthropic-client';
import { GenerationLimiter } from '../sermons/ai/generation-limiter';
import { readSermonAiConfig, type SermonAiConfig } from '../sermons/ai/sermon-ai.config';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { SermonsModule } from '../sermons/sermons.module';
import {
  PublicWorshipPonteController,
  PublicWorshipPonteSongsController,
  WorshipPonteCatalogController,
  WorshipPonteKeyController,
} from './worship-ponte.controller';
import { WorshipPonteSongsService } from './worship-ponte-songs.service';
import { WorshipPonteService } from './worship-ponte.service';
import { WorshipServicesController, WorshipTemplatesController } from './worship-services.controller';
import { WorshipServicesService } from './worship-services.service';
import { WorshipSongsController } from './worship-songs.controller';
import { WorshipSongsService } from './worship-songs.service';
import { TIMING_ALIGNER, TimingAligner, WORSHIP_AI_CONFIG } from './ai/timing-aligner';
import { WorshipTimingController } from './worship-timing.controller';
import { WorshipTimingService } from './worship-timing.service';
import { CifraSearchService } from './sync/cifra/cifra-search.service';
import { Transcriber } from './sync/transcriber.client';
import { createTranscriber, describeTranscriber } from './sync/transcriber.provider';
import { WORSHIP_SYNC_CONFIG, WorshipSyncService, readWorshipSyncConfig, type WorshipSyncConfig } from './sync/worship-sync.service';
import { WorshipSyncWorker } from './sync/worship-sync.worker';
import { WorshipYoutubeService } from './worship-youtube.service';

/** Cultos: músicas (letra, tempo, clima, áudio-guia) e roteiro. */
@Module({
  imports: [AuthModule, AccessModule, SermonsModule],
  controllers: [
    WorshipSongsController,
    WorshipTimingController,
    WorshipServicesController,
    WorshipTemplatesController,
    WorshipPonteKeyController,
    WorshipPonteCatalogController,
    PublicWorshipPonteController,
    PublicWorshipPonteSongsController,
  ],
  providers: [
    WorshipSongsService,
    WorshipServicesService,
    WorshipPonteService,
    WorshipPonteSongsService,
    WorshipTimingService,
    WorshipYoutubeService,
    CifraSearchService,
    WorshipSyncService,
    WorshipSyncWorker,
    // OpenAI (OPENAI_API_KEY) em produção; o transcritor próprio (TRANSCRIBER_URL) só no dev local.
    {
      provide: Transcriber,
      inject: [WORSHIP_SYNC_CONFIG],
      useFactory: (config: WorshipSyncConfig) => {
        if (config.provider === 'self-hosted' && !config.transcriberToken) {
          new Logger('WorshipModule').warn('TRANSCRIBER_URL definido sem TRANSCRIBER_TOKEN: o transcritor vai recusar os pedidos.');
        }
        return createTranscriber(config);
      },
    },
    // Sincronização automática pelo áudio-guia: só com um provedor de transcrição configurado.
    {
      provide: WORSHIP_SYNC_CONFIG,
      useFactory: () => {
        const config = readWorshipSyncConfig(process.env);
        new Logger('WorshipModule').log(describeTranscriber(config));
        return config;
      },
    },
    // A mesma chave e os mesmos modelos da IA das Palavras (SERMON_AI_MODELS; vale o primeiro).
    {
      provide: WORSHIP_AI_CONFIG,
      useFactory: () => {
        const config = readSermonAiConfig(process.env);
        new Logger('WorshipModule').log(`Ajuste de tempos por IA: ${config.enabled ? 'ligado' : 'desligado'}.`);
        return config;
      },
    },
    {
      provide: TIMING_ALIGNER,
      inject: [WORSHIP_AI_CONFIG],
      useFactory: (config: SermonAiConfig) =>
        config.enabled ? new TimingAligner(new Anthropic(ANTHROPIC_CLIENT_OPTIONS)) : null,
    },
    // Limite por usuário de pedidos à IA (30 por hora), em memória.
    { provide: GenerationLimiter, useFactory: () => new GenerationLimiter(30) },
  ],
})
export class WorshipModule {}
