import type { Person } from './person.ts';

// Deliberately narrower than the reference book: neither lifespan nor later allegiance.
export interface HistoryPerson extends Pick<Person, 'id' | 'name' | 'birthYear' | 'appearYear' | 'stats' |
  'aptitude' | 'tactic' | 'teachableSkill' | 'idealTitle' | 'retainerTrait'> {
  ruler: boolean;
  commander: boolean;
  titles: string[];
  death: null | {
    year: number; month: number; cause: string;
    successor: { id: number; name: string } | null;
  };
}

export interface HistoryView {
  year: number;
  aptitudeValues?:Record<'S'|'A'|'B'|'C',number>;
  ruler: string;
  people: HistoryPerson[];
  goal?:{title:string;path:string;rank:number;required:number};
  results: { personal: boolean | null; faction: boolean | null };
}

export type HistorySection = '在世' | '本军' | '已故' | '年表';

export function historyRows(history: HistoryView, section: HistorySection, query: string) {
  const text = query.trim();
  const people = history.people.filter(p => !text || String(p.id) === text ||
    [p.name, p.tactic, p.teachableSkill, p.idealTitle, p.retainerTrait, ...p.titles]
      .some(value => value?.includes(text)));
  if (section === '年表') {
    return people.flatMap(person => {
      const rows = [{ person, year: person.appearYear, month: 0 }];
      if (person.death) rows.push({ person, year: person.death.year, month: person.death.month });
      return rows;
    }).sort((a, b) => b.year - a.year || b.month - a.month || a.person.id - b.person.id);
  }
  return people.filter(p => section === '已故' ? p.death : !p.death && (section === '在世' || p.commander || p.ruler))
    .map(person => ({ person, year: person.death?.year ?? person.appearYear, month: person.death?.month ?? 0 }))
    .sort((a, b) => Number(b.person.ruler) - Number(a.person.ruler) || Number(b.person.commander) - Number(a.person.commander) ||
      b.year - a.year || b.month - a.month || a.person.id - b.person.id);
}
