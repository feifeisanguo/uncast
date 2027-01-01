import { computed, ref, watch } from 'vue';
import type { Front } from '../campaign.ts';

export function useSelection(front: () => Front, seat: string, capital = '') {
  const cityId = ref(front().career?.city ?? (front().cities.some(c=>c.id===capital && c.owner===seat) ? capital : ''));
  const unitId = ref('');
  const target = ref('');
  const tab = ref<'城池' | '军令' | '战报' | '工艺' | '人生'>(front().career?'人生':'城池');
  const group = ref('');
  const city = computed(() => front().cities.find(c => c.id === cityId.value));
  const unit = computed(() => front().units.find(u => u.id === unitId.value));
  const choices = computed(() => front().choices.filter(c => !unitId.value || c.unit === unitId.value));
  const targets = computed(() => unitId.value ? choices.value.flatMap(c => c.group === '出征' && c.target ? [c.target] : []) : []);
  const visible = computed(() => choices.value.filter(c => (!group.value || group.value === c.group) && (!target.value || target.value === c.target)));
  function all() {
    unitId.value = target.value = group.value = '';
  }
  function selectCity(id: string) {
    if (!front().cities.some(c => c.id === id)) return;
    if (targets.value.includes(id)) {
      target.value = id;
      group.value = '出征';
      tab.value = '军令';
      return;
    }
    all();
    cityId.value = id;
    tab.value = '城池';
  }
  function selectUnit(id: string) {
    const u = front().units.find(f => f.id === id);
    if (!u) return;
    all();
    unitId.value = id;
    cityId.value = u.city;
    tab.value = '军令';
  }
  watch(front, (next, old) => {
    if (!old || old.window !== next.window || next.locked !== old.locked) {
      all();
      if (next.phase === 'choice' || next.phase === 'battle') tab.value = '军令';
      else if (next.phase === 'end') tab.value = '战报';
    }
    if (next.career?.city && next.career.city!==old?.career?.city)cityId.value=next.career.city;
    if (!city.value) cityId.value = (next.cities.find(c => c.owner === seat || c.military === seat) ?? next.cities[0])?.id ?? '';
    if (unitId.value && (!unit.value || unit.value.city !== cityId.value)) all();
    if (!targets.value.includes(target.value)) target.value = '';
    if (!choices.value.some(c => c.group === group.value)) group.value = '';
  }, { immediate: true });
  return { city, unit, target, tab, group, choices, targets, visible, selectCity, selectUnit, all };
}
