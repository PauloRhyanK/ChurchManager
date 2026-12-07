import assert from 'node:assert/strict';
import test from 'node:test';
import { CifraParseError, parseCifraText } from './cifra-parser';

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

test('cifra-parser: bloco colado do navegador, com lixo no topo e no fim', () => {
  const colado = [
    'Cifra Club',
    'Tom: G',
    'Capotraste na 2ª casa',
    'Afinação: E A D G B E',
    'Compartilhar   Imprimir   Exibir',
    'Versão simplificada',
    '',
    '[Primeira Parte]',
    '      G             D',
    'Eu caminho na manhã clara',
    '[Refrão] (2x)',
    '  C          G',
    'Tu és a luz no caminho (2x)',
    '',
    '1234',
    '---',
    'Composição: Fulano de Tal',
    'Colaboração e revisão: Beltrano',
    'afinacao: meio tom abaixo',
  ].join('\n');
  assert.equal(
    parseCifraText(colado),
    '[Primeira Parte]\nEu caminho na manhã clara\n\n[Refrão]\nTu és a luz no caminho (2x)\n\n[Refrão]\nTu és a luz no caminho (2x)',
  );
});

test('cifra-parser: só lixo ou só acordes lança CifraParseError', () => {
  assert.throws(() => parseCifraText('Tom: G\nCifra Club\n123\n---'), CifraParseError);
  assert.throws(() => parseCifraText('G  D  Em\ne|--0--|\n[Refrão]\nC  G'), CifraParseError);
  assert.throws(() => parseCifraText('   \n'), CifraParseError);
});

test('cifra-parser: acordes 7M, sus4, add e baixo são descartados; letra comum fica', () => {
  const out = parseCifraText('C7M  Am7\nF#m7M  A7sus4  G7+  E7-\nC9add11  C/E\nMeu Deus');
  assert.equal(out, 'Meu Deus');
});

test('cifra-parser: marcadores de seção desconhecidos não viram letra', () => {
  for (const marker of ['[Solo]', '[Tab - Intro]', '[Tab - Solo]', '[Interlúdio]']) {
    const out = parseCifraText(`[Primeira Parte]\nA luz\n${marker}\nE|---0---|\nG D\n\nDepois`);
    assert.equal(out, '[Primeira Parte]\nA luz\n\nDepois', marker);
  }
});

test('cifra-parser: seção desconhecida fecha o bloco mesmo sem linha em branco', () => {
  assert.equal(parseCifraText('A luz\n[Solo]\nDepois'), 'A luz\n\nDepois');
});

test('cifra-parser: [Intro] com acordes na mesma linha some', () => {
  assert.equal(parseCifraText('[Intro] G D Em\n\n[Refrão]\nGlória'), '[Refrão]\nGlória');
  assert.equal(parseCifraText('[Intro] G  D/F#  Em7\n\nEu caminho'), 'Eu caminho');
});

test('cifra-parser: cabeçalho pendente não passa por uma seção instrumental descartada', () => {
  assert.equal(parseCifraText('[Refrão]\n[Solo]\nG D\n\nDepois'), 'Depois');
  assert.equal(parseCifraText('[Intro]\nG D Em\n\nEu caminho'), 'Eu caminho');
  assert.equal(parseCifraText('[Intro]\nE|---0---|\n\nEu caminho'), 'Eu caminho');
  // Cabeçalho, linha em branco e então a letra (com acordes por cima) continua valendo.
  assert.equal(parseCifraText('[Refrão]\n\nG   D\nGlória'), '[Refrão]\nGlória');
});

test('cifra-parser: [Quarta Parte] é cabeçalho como as outras partes', () => {
  assert.equal(parseCifraText('[Quarta Parte] 2x\nOutra vez'), '[Quarta Parte]\nOutra vez\n\n[Quarta Parte]\nOutra vez');
});
