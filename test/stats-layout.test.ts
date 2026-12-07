import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LAYOUT, addItem, cleanLayout, moveItemToRow, unused, type Layout } from '../apps/web/src/statsLayout.ts';

test('cleanLayout: garbage gives the default', () => {
  assert.deepEqual(cleanLayout(null), DEFAULT_LAYOUT);
  assert.deepEqual(cleanLayout({ a: 1 }), DEFAULT_LAYOUT);
});

test('cleanLayout: unknown and duplicate blocks dropped, bad width = auto, long label cut', () => {
  const l = cleanLayout([
    { type: 'row', items: [{ id: 'cpu', w: '1/2' }, { id: 'nope', w: 'auto' }, { id: 'gpu', w: 'huge' }] },
    { type: 'sep', label: 'x'.repeat(60) },
    { type: 'row', items: [{ id: 'cpu', w: '1' }] },
    { type: 'weird' },
  ]);
  assert.deepEqual(l, [
    { type: 'row', items: [{ id: 'cpu', w: '1/2' }, { id: 'gpu', w: 'auto' }] },
    { type: 'sep', label: 'x'.repeat(40) },
  ]);
});

test('cleanLayout: empty rows kept only with keepEmpty', () => {
  const v = [{ type: 'row', items: [] }];
  assert.deepEqual(cleanLayout(v), []);
  assert.deepEqual(cleanLayout(v, true), [{ type: 'row', items: [] }]);
});

test('moveItemToRow skips separators and lands at the end', () => {
  const l: Layout = [
    { type: 'row', items: [{ id: 'cpu', w: 'auto' }] },
    { type: 'sep', label: '' },
    { type: 'row', items: [{ id: 'gpu', w: 'auto' }] },
  ];
  const n = moveItemToRow(l, 0, 0, 1);
  assert.deepEqual(n[0], { type: 'row', items: [] });
  assert.deepEqual(n[2], { type: 'row', items: [{ id: 'gpu', w: 'auto' }, { id: 'cpu', w: 'auto' }] });
  assert.equal(moveItemToRow(l, 0, 0, -1), l); // no row above
  assert.deepEqual(l[0], { type: 'row', items: [{ id: 'cpu', w: 'auto' }] }); // original untouched
});

test('addItem refuses a block already placed; unused lists the rest', () => {
  const l: Layout = [{ type: 'row', items: [{ id: 'cpu', w: 'auto' }] }];
  assert.equal(addItem(l, 0, 'cpu'), l);
  assert.deepEqual(unused(l), ['gpu', 'mem', 'power', 'drives', 'fans', 'procs', 'history']);
  assert.deepEqual(unused(DEFAULT_LAYOUT), []);
});
