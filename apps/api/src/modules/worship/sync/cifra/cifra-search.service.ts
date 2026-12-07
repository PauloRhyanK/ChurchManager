import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { CifraParseError, parseCifraText } from './cifra-parser';

export interface CifraSearchResult {
  title: string;
  artist: string;
  url: string;
}

const SEARCH_URL = 'https://solr.sscdn.co/cc/c7/';
const USER_AGENT = 'Mozilla/5.0 (compatible; ChurchManager)';
const TIMEOUT_MS = 8000;
const MAX_RESULTS = 5;
/** `tipo` "2" é música; "1" é artista e "6" é álbum (sem slug de música). */
const TIPO_MUSICA = '2';
const ERRO_BUSCA = 'Não consegui buscar no Cifra Club agora. Tente de novo ou cole a letra.';
const ERRO_SEM_LETRA = 'Não encontrei letra nesse texto. Copie a cifra inteira da página.';

interface SolrDoc {
  txt?: unknown;
  art?: unknown;
  dns?: unknown;
  url?: unknown;
  tipo?: unknown;
}

/**
 * Busca no Cifra Club só pelo endpoint de busca (as páginas das cifras bloqueiam robôs).
 * A cifra em si chega por texto colado pelo usuário.
 */
@Injectable()
export class CifraSearchService {
  constructor(@Optional() private readonly fetchImpl: typeof fetch = fetch) {}

  async search(query: string): Promise<CifraSearchResult[]> {
    let body: string;
    try {
      const res = await this.fetchImpl(`${SEARCH_URL}?q=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status !== 200) throw new Error(`status ${res.status}`);
      body = await res.text();
    } catch {
      throw new BadRequestException(ERRO_BUSCA);
    }

    let docs: SolrDoc[];
    try {
      docs = this.extractDocs(body);
    } catch {
      throw new BadRequestException(ERRO_BUSCA);
    }

    const results: CifraSearchResult[] = [];
    for (const doc of docs) {
      if (results.length >= MAX_RESULTS) break;
      if (doc.tipo !== undefined && String(doc.tipo) !== TIPO_MUSICA) continue;
      const slug = typeof doc.url === 'string' ? doc.url.trim() : '';
      const dns = typeof doc.dns === 'string' ? doc.dns.trim() : '';
      if (!slug || !dns || !/^[\w.-]+$/.test(slug) || !/^[\w.-]+$/.test(dns)) continue;
      results.push({
        title: typeof doc.txt === 'string' ? doc.txt.trim() : slug,
        artist: typeof doc.art === 'string' ? doc.art.trim() : '',
        url: `https://www.cifraclub.com.br/${dns}/${slug}/`,
      });
    }
    return results;
  }

  parseText(text: string): { rawLyrics: string } {
    try {
      return { rawLyrics: parseCifraText(text) };
    } catch (e) {
      if (e instanceof CifraParseError) throw new BadRequestException(ERRO_SEM_LETRA);
      throw e;
    }
  }

  /** Aceita JSON puro ou JSONP `callback({...});`. */
  private extractDocs(body: string): SolrDoc[] {
    let text = body.trim();
    if (!text.startsWith('{')) {
      const open = text.indexOf('(');
      const close = text.lastIndexOf(')');
      if (open < 0 || close <= open) throw new Error('resposta inesperada');
      text = text.slice(open + 1, close);
    }
    const docs = (JSON.parse(text) as { response?: { docs?: unknown } }).response?.docs;
    if (!Array.isArray(docs)) throw new Error('sem docs');
    return docs as SolrDoc[];
  }
}
