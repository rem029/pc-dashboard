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
  assert.deepEqual(unused(l), ['gpu', 'mem', 'power', 'drives', 'fans', 'procs', 'history', 'specs']);
  assert.deepEqual(unused(DEFAULT_LAYOUT), []);
});

test('placeBlock: inside a row, across rows, into a new row, from hidden', async () => {
  const { placeBlock, hideBlock, moveRowTo } = await import('../apps/web/src/statsLayout.ts');
  const l: Layout = [
    { type: 'row', items: [{ id: 'cpu', w: '1/2' }, { id: 'gpu', w: 'auto' }, { id: 'mem', w: 'auto' }] },
    { type: 'sep', label: 'x' },
    { type: 'row', items: [{ id: 'fans', w: 'auto' }] },
  ];
  const ids = (x: Layout, ri: number) => { const r = x[ri]; return r.type === 'row' ? r.items.map((i) => i.id) : null; };
  assert.deepEqual(ids(placeBlock(l, 'cpu', { ri: 0, index: 2 }), 0), ['gpu', 'cpu', 'mem']); // after gpu
  assert.deepEqual(ids(placeBlock(l, 'mem', { ri: 0, index: 0 }), 0), ['mem', 'cpu', 'gpu']);
  const across = placeBlock(l, 'cpu', { ri: 2, index: 0 });
  assert.deepEqual(across[2], { type: 'row', items: [{ id: 'cpu', w: '1/2' }, { id: 'fans', w: 'auto' }] }); // width kept
  const nr = placeBlock(l, 'gpu', { newRowAt: 1 });
  assert.equal(nr.length, 4);
  assert.deepEqual(nr[1], { type: 'row', items: [{ id: 'gpu', w: 'auto' }] });
  assert.deepEqual(ids(placeBlock(l, 'procs', { ri: 2, index: 1 }), 2), ['fans', 'procs']); // from hidden
  assert.deepEqual(ids(hideBlock(l, 'gpu'), 0), ['cpu', 'mem']);
  assert.deepEqual(moveRowTo(l, 0, 3).map((r) => r.type), ['sep', 'row', 'row']);
  assert.equal(moveRowTo(l, 1, 2), l); // same place
  assert.deepEqual(ids(l, 0), ['cpu', 'gpu', 'mem']); // original untouched
});
