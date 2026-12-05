// Process helpers shared by the Stats card and the Processes page.
import { createElement } from 'react';
import type { Proc } from '../../../shared/commands.ts';

// The agent gives each process an app name (ComfyUI instead of "python"). name = what we show, prog = program.
export type Row = Proc & { prog: string };
export const withAppNames = (list: Proc[]): Row[] => list.map((p) => ({ ...p, prog: p.name, name: p.app || p.name }));

// Processes with the same app name in one row: CPU and memory summed, count of processes.
export type Group = { name: string; prog: string; cmd: string; user: string; cpu: number; memMb: number; count: number; pids: number[]; mine: boolean; protected: boolean };
export function groupProcs(list: Row[]): Group[] {
  const by = new Map<string, Group>();
  for (const p of list) {
    const g = by.get(p.name) ?? { name: p.name, prog: p.prog, cmd: p.cmd, user: p.user, cpu: 0, memMb: 0, count: 0, pids: [], mine: true, protected: false };
    g.cpu += p.cpu; g.memMb += p.memMb; g.count++; g.pids.push(p.pid);
    g.mine &&= p.mine; g.protected ||= p.protected;
    by.set(p.name, g);
  }
  return [...by.values()].map((g) => ({ ...g, cpu: Math.round(g.cpu * 10) / 10 }));
}

// "≈ 1 core": CPU % is a share of all threads, so a process maxing one thread shows only a few %.
export function coresHint(cpu: number, ncpu: number) {
  const cores = (cpu * ncpu) / 100;
  if (cores < 0.5) return null;
  return createElement('small', { className: 'dim' }, ` ≈ ${cores < 1.5 ? '1 core' : `${Math.round(cores)} cores`}`);
}
