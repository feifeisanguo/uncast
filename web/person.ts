// Presentation DTO, independent of the simulation and its protocol imports.
type Grade = 'S' | 'A' | 'B' | 'C';
export interface Person {
  id: number; surname: string; givenName: string; name: string; gender: '男' | '女';
  birthYear: number; deathYear: number; appearYear: number; faction: string; category: string;
  stats: { leadership: number; might: number; intelligence: number; politics: number; total: number };
  compatibility: number | null; aptitude: { spear: Grade; cavalry: Grade; bow: Grade };
  teachableSkill: string; tactic: string; idealTitle: string | null; retainerTrait: string | null;
}

export type Appearance = '全部' | '已登场' | '未登场';

export function appearance(person: Person, year: number) {
  return person.appearYear <= year ? '已登场' : '未登场';
}

export function filterPeople(people: Person[], year: number, status: Appearance, faction: string, query: string) {
  const text = query.trim();
  return people.filter(p => (!faction || p.faction === faction) &&
    (status === '全部' || appearance(p, year) === status) &&
    (!text || String(p.id) === text || [p.name, p.tactic, p.teachableSkill, p.idealTitle, p.retainerTrait]
      .some(value => value?.includes(text))));
}
