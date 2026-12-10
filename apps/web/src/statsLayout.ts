// Stats page layout: rows of blocks (each with a width) and separators.
// Pure data + helpers (no React, no storage) so it can be unit tested. Stored per device in prefs.ts.

export const BLOCKS = {
  cpu: 'Processor',
  gpu: 'Graphics',
  mem: 'Memory',
  power: 'Power draw',
  drives: 'Storage temps',
  fans: 'Fans',
  procs: 'Top processes',
  history: 'History charts',
  specs: 'PC specs',
} as const;
export type BlockId = keyof typeof BLOCKS;

// Width of a block in its row. auto = share the free space with the other auto blocks.
export const WIDTHS = [['auto', 'Auto'], ['1/4', '¼'], ['1/3', '⅓'], ['1/2', '½'], ['2/3', '⅔'], ['3/4', '¾'], ['1', 'Full']] as const;
export type Width = (typeof WIDTHS)[number][0];
export const FRACTION: Record<Exclude<Width, 'auto'>, number> = { '1/4': 0.25, '1/3': 1 / 3, '1/2': 0.5, '2/3': 2 / 3, '3/4': 0.75, '1': 1 };

export type Item = { id: BlockId; w: Width };
export type Row = { type: 'row'; items: Item[] } | { type: 'sep'; label: string };
export type Layout = Row[];

export const DEFAULT_LAYOUT: Layout = [
  { type: 'row', items: (['cpu', 'gpu', 'mem', 'power', 'drives'] as const).map((id) => ({ id, w: 'auto' })) },
  { type: 'row', items: [{ id: 'history', w: '1' }] },
  { type: 'row', items: [{ id: 'fans', w: 'auto' }, { id: 'procs', w: 'auto' }] },
  { type: 'row', items: [{ id: 'specs', w: '1' }] },
];

export const isBlock = (id: unknown): id is BlockId => typeof id === 'string' && Object.hasOwn(BLOCKS, id);
const isWidth = (w: unknown): w is Width => WIDTHS.some(([v]) => v === w);

// Makes any stored value a valid layout: unknown blocks and widths dropped, each block at most once.
// keepEmpty = keep rows with no blocks (the editor needs them; the saved layout drops them).
export function cleanLayout(v: unknown, keepEmpty = false): Layout {
  if (!Array.isArray(v)) return DEFAULT_LAYOUT;
  const used = new Set<BlockId>();
  const out: Layout = [];
  for (const r of v) {
    if (r?.type === 'sep') { out.push({ type: 'sep', label: String(r.label ?? '').slice(0, 40) }); continue; }
    if (r?.type !== 'row' || !Array.isArray(r.items)) continue;
    const items: Item[] = [];
    for (const i of r.items) {
      if (!isBlock(i?.id) || used.has(i.id)) continue;
      used.add(i.id);
      items.push({ id: i.id, w: isWidth(i.w) ? i.w : 'auto' });
    }
    if (items.length || keepEmpty) out.push({ type: 'row', items });
  }
  return out;
}

// Blocks not placed anywhere (= hidden), in BLOCKS order.
export function unused(l: Layout): BlockId[] {
  const used = new Set(l.flatMap((r) => (r.type === 'row' ? r.items.map((i) => i.id) : [])));
  return (Object.keys(BLOCKS) as BlockId[]).filter((id) => !used.has(id));
}

// ---- editor moves (each returns a new layout, never changes the old one) ----
const copy = (l: Layout): Layout => l.map((r) => (r.type === 'row' ? { type: 'row', items: [...r.items] } : { ...r }));
const itemsOf = (l: Layout, ri: number) => { const r = l[ri]; if (r?.type !== 'row') throw new Error(`row ${ri} is not a block row`); return r.items; };

export function moveRow(l: Layout, ri: number, dir: -1 | 1): Layout {
  const to = ri + dir;
  if (to < 0 || to >= l.length) return l;
  const n = copy(l);
  [n[ri], n[to]] = [n[to], n[ri]];
  return n;
}

export function removeRow(l: Layout, ri: number): Layout {
  return l.filter((_, i) => i !== ri);
}

export function addRow(l: Layout, row: Row): Layout {
  return [...copy(l), row];
}

export function setLabel(l: Layout, ri: number, label: string): Layout {
  const n = copy(l);
  if (n[ri]?.type === 'sep') n[ri] = { type: 'sep', label: label.slice(0, 40) };
  return n;
}

export function addItem(l: Layout, ri: number, id: BlockId): Layout {
  if (!unused(l).includes(id)) return l;
  const n = copy(l);
  itemsOf(n, ri).push({ id, w: 'auto' });
  return n;
}

export function removeItem(l: Layout, ri: number, ii: number): Layout {
  const n = copy(l);
  itemsOf(n, ri).splice(ii, 1);
  return n;
}

export function setWidth(l: Layout, ri: number, ii: number, w: Width): Layout {
  const n = copy(l);
  const items = itemsOf(n, ri);
  items[ii] = { ...items[ii], w };
  return n;
}

// Left/right inside the row.
export function moveItem(l: Layout, ri: number, ii: number, dir: -1 | 1): Layout {
  const to = ii + dir;
  const items = itemsOf(l, ri);
  if (to < 0 || to >= items.length) return l;
  const n = copy(l);
  const m = itemsOf(n, ri);
  [m[ii], m[to]] = [m[to], m[ii]];
  return n;
}

// Up/down into the next block row (separators are skipped); lands at the end of that row.
export function moveItemToRow(l: Layout, ri: number, ii: number, dir: -1 | 1): Layout {
  let to = ri + dir;
  while (to >= 0 && to < l.length && l[to].type !== 'row') to += dir;
  if (to < 0 || to >= l.length) return l;
  const n = copy(l);
  const [it] = itemsOf(n, ri).splice(ii, 1);
  itemsOf(n, to).push(it);
  return n;
}

// ---- drag and drop (editor) ----
// Where a dragged block lands: in a row at an index, or in a new row inserted at a row index.
export type Spot = { ri: number; index: number } | { newRowAt: number };

// Puts a block at a spot, from wherever it is now (or from hidden; it keeps its width).
// Rows keep their indexes: a row the block leaves stays, empty (dropped on save).
export function placeBlock(l: Layout, id: BlockId, to: Spot): Layout {
  const n = copy(l);
  let w: Width = 'auto';
  let fromRi = -1, fromIi = -1;
  for (let ri = 0; ri < n.length; ri++) {
    const r = n[ri];
    if (r.type !== 'row') continue;
    const ii = r.items.findIndex((i) => i.id === id);
    if (ii >= 0) { fromRi = ri; fromIi = ii; }
  }
  if (fromRi >= 0) w = itemsOf(n, fromRi).splice(fromIi, 1)[0].w;
  const item: Item = { id, w };
  if ('newRowAt' in to) { n.splice(to.newRowAt, 0, { type: 'row', items: [item] }); return n; }
  const index = fromRi === to.ri && fromIi < to.index ? to.index - 1 : to.index;
  itemsOf(n, to.ri).splice(index, 0, item);
  return n;
}

export function hideBlock(l: Layout, id: BlockId): Layout {
  return l.map((r) => (r.type === 'row' ? { type: 'row', items: r.items.filter((i) => i.id !== id) } : { ...r }));
}

// Moves a row so it lands in the gap `at` (0 = top, l.length = bottom), counted before the move.
export function moveRowTo(l: Layout, from: number, at: number): Layout {
  if (at === from || at === from + 1) return l;
  const n = copy(l);
  const [r] = n.splice(from, 1);
  n.splice(at > from ? at - 1 : at, 0, r);
  return n;
}

// Flex value for a block of width w in a row with this gap (px). Auto = undefined (the CSS default shares the space).
// A fraction fills exactly when the row adds up to 1.
export function flexFor(w: Width, gap: number): { flex: string } | undefined {
  if (w === 'auto') return undefined;
  const f = FRACTION[w];
  return { flex: `0 0 calc(${f * 100}% - ${gap * (1 - f)}px)` };
}
