import test from 'node:test';
import assert from 'node:assert/strict';
import { amdName, brand, cpuName, numbered, pciName, ramFromUdev } from '../apps/agent/src/modules/sensors/specs-linux.ts';
import { cleanValues, mergeSpecs, specText } from '../apps/shared/specs.ts';

test('cpu names lose the marketing marks', () => {
  assert.equal(cpuName('Intel(R) Core(TM) i7-14700K'), 'Intel Core i7-14700K');
  assert.equal(cpuName('Intel(R) Core(TM) i5-8400 CPU @ 2.80GHz'), 'Intel Core i5-8400');
  assert.equal(cpuName('AMD Ryzen 9 5900X 12-Core Processor'), 'AMD Ryzen 9 5900X');
});

test('brands are short', () => {
  assert.equal(brand('ASUSTeK COMPUTER INC.'), 'ASUS');
  assert.equal(brand('Sapphire Technology Limited'), 'Sapphire');
  assert.equal(brand('Micro-Star International Co., Ltd. [MSI]'), 'MSI');
  assert.equal(brand('NVIDIA Corporation'), 'NVIDIA');
});

const PCI = '# comment\n1002  Advanced Micro Devices, Inc. [AMD/ATI]\n\t7550  Navi 48 [Radeon RX 9070/9070 XT]\n\t\t1da2 e489  Some card\n10de  NVIDIA Corporation\n\t2206  GA102 [GeForce RTX 3080]\n';
test('pci.ids lookup stays inside the vendor', () => {
  assert.deepEqual(pciName(PCI, '10de', '2206'), { vendor: 'NVIDIA Corporation', device: 'GA102 [GeForce RTX 3080]' });
  assert.deepEqual(pciName(PCI, '1002', '2206'), { vendor: 'Advanced Micro Devices, Inc. [AMD/ATI]', device: null });
  assert.deepEqual(pciName(PCI, 'ffff', '2206'), { vendor: null, device: null });
  assert.deepEqual(pciName('', '10de', '2206'), { vendor: null, device: null });
});

test('amdgpu.ids picks the exact revision', () => {
  const ids = '7550,\tC0,\tAMD Radeon RX 9070 XT\n7550,\tC3,\tAMD Radeon RX 9070\n';
  assert.equal(amdName(ids, '7550', 'c3'), 'AMD Radeon RX 9070');
  assert.equal(amdName(ids, '7550', 'ff'), null);
});

test('memory: equal sticks are grouped, empty slots skipped', () => {
  const stick = (n: number) => `E:MEMORY_DEVICE_${n}_SIZE=17179869184\nE:MEMORY_DEVICE_${n}_TYPE=DDR5\nE:MEMORY_DEVICE_${n}_CONFIGURED_SPEED_MTS=6400\nE:MEMORY_DEVICE_${n}_MANUFACTURER=Kingston\nE:MEMORY_DEVICE_${n}_PART_NUMBER=KF564C32-16\n`;
  assert.equal(ramFromUdev(`E:MEMORY_DEVICE_0_PRESENT=0\n${stick(1)}${stick(3)}`), '32 GB (2 x 16 GB) DDR5-6400, Kingston KF564C32-16');
  assert.equal(ramFromUdev(''), null);
});

test('the user\'s text wins, added rows come last', () => {
  const found = [{ key: 'cpu', label: 'Processor', value: 'A' }, { key: 'gpu', label: 'Graphics', value: 'B' }];
  assert.deepEqual(mergeSpecs(found, { values: { gpu: 'My card' }, extra: [{ label: 'Case', value: 'C' }] }).map((r) => r.value), ['A', 'My card', 'C']);
  assert.deepEqual(mergeSpecs(undefined, undefined), []);
});

test('only real changes are stored', () => {
  const found = [{ key: 'cpu', label: 'Processor', value: 'A' }, { key: 'gpu', label: 'Graphics', value: 'B' }];
  assert.deepEqual(cleanValues(found, { cpu: 'A', gpu: ' Mine ', old: '  ' }), { gpu: 'Mine' });
});

test('equal labels are numbered, single ones are not', () => {
  const rows = ['Processor', 'Drive', 'Drive'].map((label, i) => ({ key: `k${i}`, label, value: 'x' }));
  assert.deepEqual(numbered(rows).map((r) => r.label), ['Processor', 'Drive 1', 'Drive 2']);
});

test('a renamed part keeps its current version', () => {
  const found = [{ key: 'os', label: 'System', value: 'Bazzite 43', detail: 'kernel 7.3' }];
  assert.deepEqual(mergeSpecs(found, { values: { os: 'My OS' }, extra: [] }).map(specText), ['My OS (kernel 7.3)']);
});
