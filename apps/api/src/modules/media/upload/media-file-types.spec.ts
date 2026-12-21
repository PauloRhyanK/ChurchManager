import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GB,
  MB,
  MEDIA_FILE_TYPES,
  findMediaFileType,
  matchesMediaFileType,
} from './media-file-types';

test('acha o formato pela extensão, sem olhar o tipo declarado', () => {
  assert.equal(findMediaFileType('IMG_4821.JPEG')?.ext, 'jpg');
  assert.equal(findMediaFileType('arte.final.psd')?.group, 'WORK');
  for (const name of ['virus.exe', 'sem-extensao', 'foto.heic']) assert.equal(findMediaFileType(name), null);
});

test('limites da seção 5 da especificação', () => {
  const max = (ext: string) => MEDIA_FILE_TYPES.find((t) => t.ext === ext)!.maxBytes;
  assert.deepEqual(['jpg', 'svg', 'mp4', 'mp3', 'pdf', 'zip'].map(max), [64 * MB, 5 * MB, 5 * GB, 200 * MB, 100 * MB, 500 * MB]);
});

test('os bytes decidem: executável renomeado não confere; MOV antigo, AI em PDF e SRT conferem', () => {
  const ok = (name: string, head: Buffer) => matchesMediaFileType(findMediaFileType(name)!, head);
  assert.equal(ok('a.jpg', Buffer.from('4d5a900003000000', 'hex')), false);
  assert.equal(ok('a.jpg', Buffer.from('ffd8ffe000104a46', 'hex')), true);
  assert.equal(ok('a.mov', Buffer.from('000000086d6f6f76', 'hex')), true);
  assert.equal(ok('a.ai', Buffer.from('%PDF-1.5\n')), true);
  assert.equal(ok('a.srt', Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nOlá\n')), true);
  assert.equal(ok('a.svg', Buffer.from('<html><script>')), false);
});

test('texto que por acaso casa com assinatura de vídeo continua sendo texto', () => {
  const ok = (name: string, head: Buffer) => matchesMediaFileType(findMediaFileType(name)!, head);
  assert.equal(ok('a.txt', Buffer.from('The free software')), true);
  assert.equal(ok('a.srt', Buffer.from('Our skip list\n')), true);
  assert.equal(ok('a.txt', Buffer.from([0x54, 0x00, 0x68, 0x00])), false);
  assert.equal(ok('a.jpg', Buffer.from('The free software')), false);
});
