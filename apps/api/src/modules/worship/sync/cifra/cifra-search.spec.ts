import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { CifraSearchService } from './cifra-search.service';

const fixture = readFileSync(join(__dirname, 'fixtures', 'search-response.json'), 'utf8');
const ERRO_BUSCA = 'Não consegui buscar no Cifra Club agora. Tente de novo ou cole a letra.';

function fakeFetch(body: string, status = 200, calls: Array<{ url: string; init?: RequestInit }> = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(body, { status });
  }) as unknown as typeof fetch;
}

test('cifra-search: monta até 5 resultados de músicas a partir da fixture', async () => {
  const service = new CifraSearchService(fakeFetch(fixture));
  const results = await service.search('ressuscita me');
  assert.ok(results.length > 0 && results.length <= 5);
  // álbuns e artistas (sem slug de música) ficam de fora
  assert.deepEqual(results[0], { title: 'Ressuscita-me', artist: 'Aline Barros', url: 'https://www.cifraclub.com.br/aline-barros/ressuscita-me/' });
  assert.ok(results.every((r) => /^https:\/\/www\.cifraclub\.com\.br\/[^/]+\/[^/]+\/$/.test(r.url)));
});

test('cifra-search: limita a 5 resultados', async () => {
  const docs = Array.from({ length: 9 }, (_, i) => ({ txt: `M${i}`, art: 'A', dns: 'a', url: `m${i}`, tipo: '2' }));
  const service = new CifraSearchService(fakeFetch(JSON.stringify({ response: { docs } })));
  assert.equal((await service.search('m')).length, 5);
});

test('cifra-search: aceita resposta JSONP', async () => {
  const service = new CifraSearchService(fakeFetch(`callback(${fixture});`));
  const results = await service.search('ressuscita');
  assert.equal(results[0].url, 'https://www.cifraclub.com.br/aline-barros/ressuscita-me/');
});

test('cifra-search: monta a url com o termo codificado e cabeçalhos', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const service = new CifraSearchService(fakeFetch(fixture, 200, calls));
  await service.search('ressuscita me & +');
  assert.equal(calls[0].url, 'https://solr.sscdn.co/cc/c7/?q=ressuscita%20me%20%26%20%2B');
  assert.equal((calls[0].init?.headers as Record<string, string>)['User-Agent'], 'Mozilla/5.0 (compatible; ChurchManager)');
  assert.ok(calls[0].init?.signal);
});

test('cifra-search: fetch falhando, status diferente de 200 ou JSON inválido lançam BadRequest em pt-BR', async () => {
  const falha = (async () => {
    throw new Error('timeout');
  }) as unknown as typeof fetch;
  for (const impl of [falha, fakeFetch('x', 500), fakeFetch('não é json')]) {
    await assert.rejects(new CifraSearchService(impl).search('abc'), (e: unknown) => {
      assert.ok(e instanceof BadRequestException);
      assert.equal((e as BadRequestException).message, ERRO_BUSCA);
      return true;
    });
  }
});

test('cifra-search: parseText devolve rawLyrics de parseCifraText', () => {
  const service = new CifraSearchService(fakeFetch(fixture));
  assert.deepEqual(service.parseText('G  D\nEu ando com Deus'), { rawLyrics: 'Eu ando com Deus' });
});

test('cifra-search: parseText de texto sem letra lança BadRequest', () => {
  const service = new CifraSearchService(fakeFetch(fixture));
  assert.throws(
    () => service.parseText('G D Em\nC Am'),
    (e: unknown) => e instanceof BadRequestException && e.message === 'Não encontrei letra nesse texto. Copie a cifra inteira da página.',
  );
});
