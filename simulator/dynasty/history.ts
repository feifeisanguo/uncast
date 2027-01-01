import { aptitudeValues } from '../../engine/rules/mentorship.ts';
import type { Briefing } from '../../engine/core/briefing.ts';
import type { Person } from '../../protocol/plugin.ts';
import type { HistoryPerson, HistoryView } from '../../web/history.ts';

interface Era {
  year: number;
  ruler: string | null;
  commanders: { unitId: string; personId: string | null }[];
  arrivals: string[];
  records: { year: number; month: number; personId: string; cause: string; successorId: string | null }[];
}
interface Life {
  era?: Era;
  descendants?: Omit<Person,'deathYear'>[];
  ambition?: {title:string;path:'martial'|'civil'|'virtue'|'trade'|'risk';rank:number;required:number};
  world?: { monthId: number } | null;
  biographies?: { characterId: string; titles: string[] }[];
  achieved?: boolean | null;
  faction?: { achieved: boolean } | null;
}

// VIEW-001: the register supplies descriptions, never visibility or an office.
function roster(b: Briefing, people: readonly Person[]) {
  const life = b.view.domains.life as Life | undefined;
  const era = life?.era;
  if (!era) return;
  const arrived = new Set(era.arrivals);
  type VisiblePerson=Omit<Person,'deathYear'>;
  const known = new Map<string, VisiblePerson>();
  for (const p of [...people,...life.descendants??[]]) {
    if (p.birthYear <= p.appearYear && p.appearYear <= era.year) known.set(String(p.id), p);
  }
  // The historical campaign opens in February. At C5 the week counter has
  // already advanced; prefer the number of months actually sealed at C6.
  const months = life.world?.monthId ?? Math.floor(b.view.weekIndex / 4);
  const month = (1 + months) % 12 + 1;
  const deaths = new Map<string, Era['records'][number]>();
  for (const r of era.records) {
    const p = known.get(r.personId);
    if (!p || r.year < p.appearYear || r.year > era.year ||
        r.month < 1 || r.month > 12 || (r.year === era.year && r.month > month)) continue;
    deaths.set(r.personId, r);
  }
  for (const id of known.keys()) {
    if (!arrived.has(id) && !deaths.has(id)) known.delete(id);
  }
  const living = (id: string | null) => id !== null && !deaths.has(id) ? known.get(id) : undefined;
  const assignments = new Map(era.commanders.map(c => [c.unitId, c.personId]));
  const officers = new Map<string, VisiblePerson | undefined>();
  for (const { unit } of b.units) officers.set(unit.id, living(assignments.get(unit.id) ?? null));
  return { life, era, known, deaths, living, officers };
}

export function currentNames(b: Briefing, people: readonly Person[], original: Map<string, string>): Map<string, string> {
  const visible = roster(b, people);
  if (!visible) return original;
  // Do not carry the opening atlas's enemy names or previous incumbents forward.
  return new Map(Array.from(visible.officers, ([unitId, p]) => [unitId, p?.name ?? '署理守军']));
}

export function historyReport(b: Briefing, people: readonly Person[]): { history?: HistoryView } {
  const visible = roster(b, people);
  if (!visible) return {};
  const { life, era, known, deaths, living, officers } = visible;
  const ruler = living(era.ruler);
  const commanders = new Set(officers.values());
  const titles = new Map(life.biographies?.map(row => [row.characterId, row.titles]));
  const entries: HistoryPerson[] = [];
  for (const [key, p] of known) {
    const record = deaths.get(key);
    // A later death does not erase an earlier handover. Resolve within the
    // published lives only, and never identify a successor before their debut.
    const next = record?.successorId ? known.get(record.successorId) : undefined;
    const end = record?.successorId ? deaths.get(record.successorId) : undefined;
    const successor = next && record && next !== p && next.appearYear <= record.year &&
      (!end || end.year > record.year || (end.year === record.year && end.month > record.month))
      ? { id: next.id, name: next.name } : null;
    const { id, name, birthYear, appearYear, tactic, teachableSkill, idealTitle, retainerTrait } = p;
    const { leadership, might, intelligence, politics, total } = p.stats;
    const { spear, cavalry, bow } = p.aptitude;
    entries.push({
      id, name, birthYear, appearYear, tactic, teachableSkill, idealTitle, retainerTrait,
      stats: { leadership, might, intelligence, politics, total }, aptitude: { spear, cavalry, bow },
      ruler: p === ruler, commander: commanders.has(p), titles: [...titles.get(key) ?? []],
      death: record ? { year: record.year, month: record.month, cause: record.cause, successor } : null,
    });
  }
  return { history: {
    year: era.year, ruler: ruler?.name ?? '主公空缺', people: entries, aptitudeValues:{...aptitudeValues},
    ...(life.ambition?{goal:{...life.ambition,path:({martial:'武略',civil:'治政',virtue:'仁德',trade:'商道',risk:'谋略'})[life.ambition.path]}}:{}),
    results: { personal: life.achieved ?? null, faction: life.faction?.achieved ?? null },
  } };
}
