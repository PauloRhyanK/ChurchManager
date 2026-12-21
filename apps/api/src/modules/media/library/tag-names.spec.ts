import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanTagName, tagSlug, uniqueTagNames } from './tag-names';

test('etiqueta: grafias que só diferem em maiúscula, acento ou espaço são a mesma', () => {
  assert.deepEqual([cleanTagName('  Louvor   de  domingo '), tagSlug('LOUVÔR'), tagSlug('Ação Social')], ['Louvor de domingo', 'louvor', 'acao social']);
  assert.deepEqual(uniqueTagNames(['Louvor', ' louvor ', 'LOUVÔR', '  ', 'Jovens']), ['Louvor', 'Jovens']);
});
