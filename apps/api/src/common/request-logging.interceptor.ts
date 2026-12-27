import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { redactSecrets } from './redact.util';

/** Links sem conta da mídia (envio de fotos, aprovação, acompanhamento): o token vai no caminho e os dados de quem usa, no corpo. */
const PUBLIC_MEDIA_LINK = /(\/public\/tenants\/[^/]+\/media\/(?:upload-links|approvals|requests)\/)[^/?]+/;

/**
 * Rotas cujo corpo é privado e não vai para o log: as palavras do pregador; CPF, nascimento e contato na Área do
 * membro; motivos e mensagens das filas do site no painel. Em minúsculas: o Express não diferencia maiúsculas.
 */
const PRIVATE_BODY_PATHS = ['/admin/tenants/me/sermons', '/member-area/', '/members/site-requests', '/site-account'];

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<{
      method?: string;
      originalUrl?: string;
      body?: unknown;
    }>();
    const started = Date.now();
    const url = req.originalUrl?.replace(PUBLIC_MEDIA_LINK, '$1[REDACTED]');
    const privateBody =
      PUBLIC_MEDIA_LINK.test(req.originalUrl ?? '') || PRIVATE_BODY_PATHS.some((path) => (req.originalUrl ?? '').toLowerCase().includes(path));
    // eslint-disable-next-line no-console
    console.log(
      '[HTTP] request',
      privateBody
        ? { method: req.method, url }
        : { method: req.method, url, body: redactSecrets(req.body) },
    );

    return next.handle().pipe(
      tap({
        next: () => {
          // eslint-disable-next-line no-console
          console.log('[HTTP] response', {
            method: req.method,
            url,
            elapsedMs: Date.now() - started,
          });
        },
      }),
    );
  }
}

