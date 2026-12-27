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

/** Rotas cujo corpo é texto privado do usuário (as palavras do pregador): o corpo não vai para o log. */
const PRIVATE_BODY_PATHS = ['/admin/tenants/me/sermons'];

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
      PUBLIC_MEDIA_LINK.test(req.originalUrl ?? '') || PRIVATE_BODY_PATHS.some((path) => (req.originalUrl ?? '').includes(path));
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

