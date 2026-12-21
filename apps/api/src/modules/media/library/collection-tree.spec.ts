import assert from 'node:assert/strict';
import test from 'node:test';
import { depthOf, descendantIds, moveProblem, subtreeHeight } from './collection-tree';

const rows = [
  { id: 'a', parentId: null },
  { id: 'b', parentId: 'a' },
  { id: 'c', parentId: 'b' },
  { id: 'd', parentId: 'c' },
  { id: 'x', parentId: null },
  { id: 'y', parentId: 'x' },
];

test('árvore: até 4 níveis e sem ciclo ao mover', () => {
  assert.deepEqual([depthOf(rows, 'd'), subtreeHeight(rows, 'x'), descendantIds(rows, 'b').sort()], [4, 2, ['b', 'c', 'd']]);
  // 3 + 2 = 5; 2 + 2 = 4
  assert.deepEqual([moveProblem(rows, 'a', 'c'), moveProblem(rows, 'x', 'c'), moveProblem(rows, 'x', 'b')], ['CYCLE', 'TOO_DEEP', null]);
});

test('árvore: mover para a raiz e para si mesma', () => {
  assert.deepEqual([moveProblem(rows, 'd', null), moveProblem(rows, 'b', 'b')], [null, 'CYCLE']);
});
