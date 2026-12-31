import type { CompiledRuleset } from '../protocol/plugin.ts';
import { isChoice, responses, validMandate, type MandateView } from '../web/mandate.ts';
import { openMandate } from './mandate.ts';

// One decision per independent exercise. Its window is also its one-shot request key.
// Names and specialties come from the supplied 184 roster (609, 958); the posting is a scenario premise.
export function createMandateDesk(rules: CompiledRuleset, capacity: number, ttl: number) {
  function start(previous?: string) {
    const run = openMandate(rules);
    const view: MandateView = {
      windowId: crypto.randomUUID(),
      identity: { name: '刘辟', role: 'general', specialty: '农业', aspiration: '武术师范' },
      order: { issuer: '张角', target: '巨鹿' },
      status: 'pending', actions: responses, result: null,
    };
    return { view, previous, run, last: Date.now() };
  }
  type Entry = ReturnType<typeof start>;
  const entries = new Map<string, Entry>();
  function find(key?: string) {
    if (!key) return;
    const entry = entries.get(key);
    return entry && Date.now() - entry.last < ttl ? entry : undefined;
  }
  function keep(key: string, entry: Entry) {
    entries.delete(key);
    if (entries.size >= capacity) entries.delete(entries.keys().next().value!);
    entry.last = Date.now();
    entries.set(key, entry);
    return entry.view;
  }
  return {
    bind() {
      const key = crypto.randomUUID();
      return { key, view: keep(key, start()) };
    },
    current(key: string) {
      const entry = find(key);
      return entry && keep(key, entry);
    },
    apply(key: string, action: 'answer' | 'restart', body: Record<string, unknown>): MandateView | 'invalid' | 'closed' | 'expired' {
      const entry = find(key);
      if (!entry) return 'expired';
      const { view } = entry;
      if (!Object.hasOwn(body, 'windowId') || typeof body.windowId !== 'string') return 'invalid';
      if (action === 'restart') {
        if (Object.keys(body).length !== 1) return 'invalid';
        if (body.windowId === entry.previous) return view;
        if (view.windowId !== body.windowId || view.status !== 'answered') return 'closed';
        return keep(key, start(view.windowId));
      }
      if (!Object.hasOwn(body, 'choice') || !isChoice(body.choice) || Object.keys(body).length !== 2) return 'invalid';
      if (body.windowId !== view.windowId) return 'closed';
      if (view.status !== 'pending') return view.result?.choice === body.choice ? view : 'closed';
      // Fail closed if execution or projection fails. Never offer a replacement decision in that window.
      entry.view = { ...view, status: 'frozen', actions: [] };
      const result = entry.run.answer(body.choice);
      const next: MandateView = { ...view, status: 'answered', actions: [], result };
      if (result.choice !== body.choice || !validMandate(next)) throw Error('INCOMPLETE_REPLY');
      entry.view = next;
      return keep(key, entry);
    },
  };
}
