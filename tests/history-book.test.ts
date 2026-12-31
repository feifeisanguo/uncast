import { expect, test } from 'bun:test';
import type { Briefing } from '../engine/core/briefing.ts';
import { Room } from '../engine/core/room.ts';
import { chronicle } from '../simulator/chronicle.ts';
import { digest } from '../simulator/cli.ts';
import { currentNames, historyReport } from '../simulator/dynasty/history.ts';
import { report } from '../simulator/dynasty/report.ts';
import { loadRuleset } from '../simulator/loader.ts';
import { historyRows } from '../web/history.ts';

const rules = await loadRuleset('.', 'yellow', digest);
const people = rules.register!;
const { script, atlas, units } = chronicle(rules, ['f609']);
const original = new Map(units.map(u => [u.id, u.name]));
const opening = Room.create(script, rules, digest, 0).briefing('f609');
const posting = (unitId: string, personId: string | null) => ({ unitId, personId });
const death = (personId: string, successorId: string | null, year = 184, month = 12, cause = '任内病故') =>
  ({ personId, successorId, year, month, cause });
function snapshot(era: object, extra = {}): Briefing {
  const life = { ...opening.view.domains.life as object, era: { year: 185, ruler: '522', arrivals: ['522', '147', '187'], records: [death('609', '522')],
    commanders: [posting('army.c6', '147')], ...era }, ...extra };
  return { ...opening, view: { ...opening.view, weekIndex: 44, domains: { ...opening.view.domains, life } } };
}

test('VIEW-001: no era leaves the original campaign and name map untouched', () => {
  expect(historyReport(opening, people)).toEqual({});
  expect(currentNames(opening, people, original)).toBe(original);
  expect(original.get('army.c6')).toBe('张角');
});

test('VIEW-001: the historical preset projects the actual opening ruler and the seat’s garrisons only', async () => {
  const historical = await loadRuleset('.', 'historical', digest);
  const { script } = chronicle(historical, ['f609']);
  const b = Room.create(script, historical, digest, 0).briefing('f609');
  const h = historyReport(b, historical.register!).history!;
  expect(h.year).toBe(184);
  expect(h.ruler).toBe('张角');
  expect(currentNames(b, historical.register!, original).get('army.c6')).toBe('张角');
  expect(historyRows(h, '本军', '').map(r => r.person.name).sort()).toEqual(b.units.map(u => original.get(u.unit.id)!).sort());
  expect(historyRows(h, '已故', '')).toEqual([]);
  expect(historyRows(h, '在世', '609')[0]?.person).toMatchObject({ name: '张角', ruler: true, commander: true,
    birthYear: 140, appearYear: 184, tactic: '太平要术', idealTitle: '大贤良师', death: null });
  expect(JSON.stringify(h)).not.toMatch(/deathYear|诸葛亮|颜良|刘胄|army\./);
});

test('LIFE-004: public succession and own army postings are distinct, vacancies never reuse genesis names', () => {
  const b = snapshot({ arrivals: ['609', '147', '522'], commanders: [posting('army.c4', '609'),
    posting('army.c6', '147'), posting('army.c7', null), posting('army.c8', '999999'), posting('army.c17', '441'),
    posting('enemy.private', '522')] });
  const names = currentNames(b, people, original);
  expect([...names.keys()]).toEqual(b.units.map(u => u.unit.id));
  expect(names.get('army.c6')).toBe('关羽');
  for (const id of ['army.c4', 'army.c7', 'army.c8', 'army.c17', 'army.c19']) expect(names.get(id)).toBe('署理守军');
  expect(original.get('army.c6')).toBe('张角');
  expect(report(b, { names, atlas, gameplay: rules.gameplay! }).units.find(u => u.id === 'army.c6')?.name).toBe('关羽');
  const h = historyReport(b, people).history!;
  expect(h.ruler).toBe('曹操');
  expect(historyRows(h, '本军', '').map(r => [r.person.name, r.person.commander])).toEqual([['曹操', false], ['关羽', true]]);
  expect(historyRows(h, '已故', '')[0]?.person).toMatchObject({ name: '张角', ruler: false, commander: false,
    death: { year: 184, month: 12, cause: '任内病故', successor: { id: 522, name: '曹操' } } });
  for (const ruler of ['609', '441', null]) expect(historyReport(snapshot({ ruler }), people).history?.ruler).toBe('主公空缺');
});

test('VIEW-001: changing future data, private units and hidden people cannot change the serialized book or names', () => {
  const plain = snapshot({});
  const masked = snapshot({ arrivals: ['522', '147', '187', '441', '948'], records: [death('609', '522'),
    death('147', null, 185, 2, '尚未发生'), death('522', '441', 220), death('441', null, 184), death('948', null, 184)],
    commanders: [posting('army.c6', '147'), posting('secret.enemy', '187')] },
    { biographies: [{ characterId: '441', titles: ['绝密'] }], privateTroops: 731, available: ['441'] });
  const altered = people.map(p => ({ ...p, deathYear: 9888, faction: '未来归属', name: p.id === 441 ? '未到时间' : p.name,
    stats: { ...p.stats, hidden: '内部' } }));
  const json = JSON.stringify(historyReport(masked, altered));
  expect(json).toBe(JSON.stringify(historyReport(plain, people)));
  expect(json).not.toMatch(/deathYear|9888|未来归属|未到时间|尚未发生|内部|刘胄|绝密|secret|army\.|available|privateTroops/);
  expect(currentNames(masked, altered, original)).toEqual(currentNames(plain, people, original));
  const hidden = historyReport(snapshot({ ruler: '132', records: [death('609', '132')] }), people).history!;
  expect(hidden.ruler).toBe('主公空缺');
  expect(hidden.people.find(p => p.id === 609)?.death?.successor).toBeNull();
  expect(JSON.stringify(hidden)).not.toContain('何进'); // Already of age, but not authorized by arrivals.
});

test('LIFE-001/007: visible register traits, public titles and seat outcomes stay distinct and searchable', () => {
  const h = historyReport(snapshot({}, { biographies: [{ characterId: '147', titles: ['百战将'] }],
    achieved: false, faction: { achieved: true } }), people).history!;
  expect(h.results).toEqual({ personal: false, faction: true });
  expect(historyReport(snapshot({}), people).history?.results).toEqual({ personal: null, faction: null });
  for (const text of [' 关羽 ', '147', '军神', '豪杰', '美髯公', '枪术调练', '百战将']) {
    expect(historyRows(h, '在世', text).map(r => r.person.id)).toEqual([147]);
  }
  expect(historyRows(h, '在世', '14')).toEqual([]);
  expect(historyRows(h, '在世', '张角')).toEqual([]);
  expect(historyRows(h, '在世', '颜良')[0]?.person).toMatchObject({ birthYear: 160, appearYear: 185, commander: false });
  expect(historyRows(h, '年表', '张角').map(r => [r.year, r.month])).toEqual([[184, 12], [184, 0]]);
  const namesakes = historyReport(snapshot({ year: 219, arrivals: ['917', '918', '919'], records: [] }), people).history!;
  expect(historyRows(namesakes, '在世', '李丰').map(r => r.person.id)).toEqual([917, 918, 919]);
});

test('LIFE-004: retain a historical chain without assigning a later arrival to an earlier office', () => {
  const h = historyReport(snapshot({ year: 221, ruler: null, arrivals: ['187'], records: [death('609', '522'),
    death('522', '609', 220, 12, '寿终'), death('661', '187')] }), people).history!;
  expect(historyRows(h, '已故', '').map(r => [r.person.id, r.person.death?.successor?.id ?? null])).toEqual([
    [522, null], [609, 522], [661, null],
  ]);
  expect(historyRows(h, '本军', '')).toEqual([]);
  expect(historyRows(h, '年表', '').map(r => r.year)).toEqual([220, 185, 184, 184, 184, 184, 184]);
});
