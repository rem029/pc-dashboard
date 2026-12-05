// Registered PCs (agents). Each gets its own token when added in Settings; only the token's SHA-256 is stored.
// The id comes from the registration, not from what the agent says, so one PC's token can't pose as another.
// The bootstrap AGENT_TOKEN env var still works (for the first PC / dev); it uses the id the agent sends.
import { randomBytes, createHash } from 'node:crypto';
import { db } from './db.ts';

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

export type Registered = { id: string; name: string; created: number; last_seen: number | null };

export function listRegistered(): Registered[] {
  return db.prepare('SELECT id, name, created, last_seen FROM agents ORDER BY created').all() as Registered[];
}

// Returns the token once; it can't be shown again.
export function registerAgent(name: string): { id: string; token: string } {
  const id = slug(name);
  if (!id) throw new Error('give the PC a name (letters or numbers)');
  if (db.prepare('SELECT 1 FROM agents WHERE id = ?').get(id)) throw new Error(`a PC named ${id} already exists`);
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO agents (id, name, token_hash, created) VALUES (?, ?, ?, ?)').run(id, name.trim().slice(0, 60), hash(token), Date.now());
  return { id, token };
}

export function removeAgent(id: string): boolean {
  return db.prepare('DELETE FROM agents WHERE id = ?').run(id).changes > 0;
}

// Registered id for a token, or null.
export function agentForToken(token: string): string | null {
  const row = db.prepare('SELECT id FROM agents WHERE token_hash = ?').get(hash(token)) as { id: string } | undefined;
  return row?.id ?? null;
}

export function touchAgent(id: string) {
  db.prepare('UPDATE agents SET last_seen = ? WHERE id = ?').run(Date.now(), id);
}
