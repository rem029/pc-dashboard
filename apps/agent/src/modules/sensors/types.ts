// What one operating system has to provide. linux.ts does it for Linux; Windows = a windows.ts with the same
// shape + one line in READERS (index.ts). Nothing outside this folder knows where the values come from.
import type { Hello, Sample } from '../../../../shared/protocol.ts';
import type { DiskSpace } from '../../../../shared/commands.ts';
import type { SpecRow } from '../../../../shared/specs.ts';

export type SensorReader = {
  readSample(): Omit<Sample, 'fanCtl'>;   // every second; a value that can't be read = null
  sensorLabels(): Hello['labels'];        // default names of the fans and drives found
  readSpecs(): SpecRow[];                 // CPU, graphics card, motherboard, … (once, at agent start)
  readDisks(): Promise<DiskSpace[]>;      // mounted block file systems and their space
};
