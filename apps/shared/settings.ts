// Settings schemas, shared by core (validates + stores), agent (declares its module settings) and the UI
// (renders the form). A schema is plain JSON so it can travel in the agent's hello and in API replies.
//
// Every service has one section: { id, title, help?, fields }. Values are a flat object { key: value }.

export type Field =
  | { key: string; label: string; help?: string; type: 'int'; min: number; max: number; unit?: string; default: number }
  | { key: string; label: string; help?: string; type: 'bool'; default: boolean }
  | { key: string; label: string; help?: string; type: 'string'; maxLength: number; default: string }
  | { key: string; label: string; help?: string; type: 'enum'; options: { value: string; label: string }[]; default: string }
  | { key: string; label: string; help?: string; type: 'time'; default: string }   // "HH:MM" (24 h)
  | { key: string; label: string; help?: string; type: 'days'; default: string }   // "Mon,Tue,..." (any subset, may be empty)
  | { key: string; label: string; help?: string; type: 'secret'; maxLength: number; default: string }; // password: never sent back

// A secret is never sent to the browser: it gets SECRET_SET (stored, not shown) or '' (not set).
// Saving SECRET_SET back keeps the stored value; anything else replaces it ('' clears it).
export const SECRET_SET = '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022';
export function maskSecrets(section: Section, v: Values): Values {
  const out = { ...v };
  for (const f of section.fields) if (f.type === 'secret') out[f.key] = v[f.key] ? SECRET_SET : '';
  return out;
}

export const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export type Section = { id: string; title: string; help?: string; fields: Field[] };
export type Values = Record<string, number | boolean | string>;

export function defaults(section: Section): Values {
  return Object.fromEntries(section.fields.map((f) => [f.key, f.default]));
}

// Stored values on top of the defaults; unknown or no-longer-valid keys fall back to the default
// (a schema change must never break startup).
export function withDefaults(section: Section, stored: unknown): Values {
  const out = defaults(section);
  if (!stored || typeof stored !== 'object') return out;
  for (const f of section.fields) {
    const v = (stored as Record<string, unknown>)[f.key];
    if (v !== undefined && fieldError(f, v) === null) out[f.key] = v as Values[string];
  }
  return out;
}

// Returns a readable message, or null when the value is fine.
export function fieldError(f: Field, v: unknown): string | null {
  switch (f.type) {
    case 'int':
      return Number.isInteger(v) && (v as number) >= f.min && (v as number) <= f.max ? null : `${f.label}: a whole number ${f.min}-${f.max}`;
    case 'bool':
      return typeof v === 'boolean' ? null : `${f.label}: on or off`;
    case 'string':
    case 'secret':
      return typeof v === 'string' && v.length <= f.maxLength ? null : `${f.label}: text up to ${f.maxLength} characters`;
    case 'enum':
      return f.options.some((o) => o.value === v) ? null : `${f.label}: pick one of ${f.options.map((o) => o.label).join(', ')}`;
    case 'time':
      return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? null : `${f.label}: a time like 22:00`;
    case 'days':
      return typeof v === 'string' && (v === '' || v.split(',').every((d) => WEEK_DAYS.includes(d))) ? null : `${f.label}: days like Mon,Tue`;
  }
}

// Validates a partial update against the current values. Throws with every problem in one message.
export function validateSection(section: Section, current: Values, update: unknown): Values {
  if (!update || typeof update !== 'object' || Array.isArray(update)) throw new Error('settings must be an object');
  const next = { ...current };
  const errors: string[] = [];
  for (const [k, v] of Object.entries(update)) {
    const f = section.fields.find((x) => x.key === k);
    if (!f) { errors.push(`${section.title}: unknown setting ${k}`); continue; }
    if (f.type === 'secret' && v === SECRET_SET) continue; // unchanged
    const err = fieldError(f, v);
    if (err) errors.push(err);
    else next[k] = v as Values[string];
  }
  if (errors.length) throw new Error(errors.join('; '));
  return next;
}
