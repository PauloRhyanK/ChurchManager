import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { CifraParseError, parseCifraHtml, parseCifraText } from './cifra-parser';

// As fixtures preservam a marcação real do Cifra Club (h1/h2, <pre>, <b> nos
// acordes, tablatura, rótulos de seção), com letra sintética e reduzida.
const fixture = (nome: string) => readFileSync(join(__dirname, 'fixtures', nome), 'utf8');

test('cifra-parser: remove linhas de acordes e tablatura', () => {
  const out = parseCifraText(
    ['Intro: G D Em', 'G   D/F#   Em7', 'Eu caminho na manhã', 'e|---0---|', 'B|-1-----|', 'Solo: C D', 'Riff: E5', 'Tab - ponte', 'C  Am(add9)  F9'].join('\n'),
  );
  assert.equal(out, 'Eu caminho na manhã');
});

test('cifra-parser: remove acordes inline', () => {
  assert.equal(parseCifraText('[G]Eu ando [D/F#]com [Em7]Deus'), 'Eu ando com Deus');
});

test('cifra-parser: transforma seções em cabeçalhos com linha em branco', () => {
  const out = parseCifraText('[Primeira Parte]\nA luz\nbrilha\n[Refrão]\nGlória\n\n[Ponte]\nNada\n[Pré-Refrão]\nSobe\n[Parte 2]\nOutra\n[Final]\nFim');
  assert.equal(
    out,
    '[Primeira Parte]\nA luz\nbrilha\n\n[Refrão]\nGlória\n\n[Ponte]\nNada\n\n[Pré-Refrão]\nSobe\n\n[Parte 2]\nOutra\n\n[Final]\nFim',
  );
});

test('cifra-parser: expande Refrão 2x', () => {
  assert.equal(parseCifraText('Refrão 2x\nAleluia\nReinarás'), '[Refrão]\nAleluia\nReinarás\n\n[Refrão]\nAleluia\nReinarás');
  assert.equal(parseCifraText('[Refrão] (3x)\nAleluia\n\nOutra'), '[Refrão]\nAleluia\n\n[Refrão]\nAleluia\n\n[Refrão]\nAleluia\n\nOutra');
});

test('cifra-parser: mantém (2x) de linha', () => {
  assert.equal(parseCifraText('[G]Santo és Senhor (2x)\nC  G'), 'Santo és Senhor (2x)');
});

test('cifra-parser: cifra sem seções devolve só estrofes', () => {
  assert.equal(parseCifraText('G  D\nPrimeira\nlinha\n\n\n\nEm  C\nSegunda\n\n'), 'Primeira\nlinha\n\nSegunda');
});

test('cifra-parser: cabeçalho sem letra não sobra no resultado', () => {
  assert.equal(parseCifraText('[Intro]\nG D\n\n[Refrão]\nLetra'), '[Refrão]\nLetra');
});

test('cifra-parser: parseCifraHtml lê título, artista e letra da fixture', () => {
  const r = parseCifraHtml(fixture('cifra-refrao-ponte.html'));
  assert.equal(r.title, 'Luz no Caminho');
  assert.equal(r.artist, 'Artista Exemplo');
  assert.deepEqual(r.rawLyrics.split('\n').slice(0, 3), [
    '[Primeira Parte]',
    'Eu caminho na manhã clara',
    'E a tua luz me encontra',
  ]);
  assert.ok(r.rawLyrics.includes('[Pré-Refrão]\nSegura a minha mão'));
  assert.ok(r.rawLyrics.includes('Tu és a luz no caminho (2x)'));
  assert.ok(r.rawLyrics.includes('[Ponte]\nNada me faltará'));
  assert.ok(!/Intro|D\/F#/.test(r.rawLyrics));
});

test('cifra-parser: fixture com tablatura e Refrão 2x', () => {
  const r = parseCifraHtml(fixture('cifra-tablatura-refrao2x.html'));
  assert.equal(r.title, 'Terra & Céu');
  assert.equal(r.artist, 'Banda Teste');
  assert.equal(
    r.rawLyrics,
    'O céu declara a tua glória\nA terra canta o teu nome\n\n' +
      '[Refrão]\nAleluia, aleluia\nPara sempre reinarás\n\n[Refrão]\nAleluia, aleluia\nPara sempre reinarás\n\n' +
      'Sobre nós tua paz',
  );
});

test('cifra-parser: parseCifraHtml sem <pre> lança CifraParseError', () => {
  assert.throws(() => parseCifraHtml('<html><h1>X</h1></html>'), CifraParseError);
  assert.throws(() => parseCifraHtml('<pre>G  D\ne|--0--|</pre>'), CifraParseError);
});
