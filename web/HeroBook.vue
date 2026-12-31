<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { appearance, filterPeople, type Appearance, type Person } from './person.ts';

const props = defineProps<{ year: number; people: Person[] }>();
const book = ref<HTMLDialogElement>();
const portrait = ref<HTMLDialogElement>();
const list = ref<HTMLElement>();
const query = ref('');
const status = ref<Appearance>('全部');
const faction = ref('');
const factions = computed(() => [...new Set(props.people.map(p => p.faction))]);
const matches = computed(() => filterPeople(props.people, props.year, status.value, faction.value, query.value));
const page = ref(1);
const size = 24;
const pages = computed(() => Math.max(1, Math.ceil(matches.value.length / size)));
const rows = computed(() => matches.value.slice((page.value - 1) * size, page.value * size));
const selected = ref<number>();
const person = computed(() => props.people.find(p => p.id === selected.value));

function turn(to: number) {
  page.value = to;
  if (list.value) list.value.scrollTop = 0;
}
watch([query, status, faction, () => props.year], () => turn(1));
watch(pages, n => { if (page.value > n) turn(n); });
watch(person, p => { if (!p) portrait.value?.close(); });
function clear() {
  query.value = '';
  status.value = '全部';
  faction.value = '';
}
function inspect(id: number) {
  selected.value = id;
  portrait.value?.showModal();
  if (portrait.value) portrait.value.scrollTop = 0;
}
</script>

<template>
  <template v-if="people.length">
    <button type="button" aria-haspopup="dialog" @click="book?.showModal()">人物志</button>
    <dialog ref="book" class="folio" aria-label="人物志">
      <div class="head">
        <h2>人物志 <small>公元 {{ year }} 年</small></h2>
        <button type="button" @click="book?.close()">合卷</button>
      </div>
      <p class="note">原版图鉴 · 非实时情报，不代表全体在任。登场仅按原表年份判定。</p>
      <div class="filters">
        <input v-model="query" type="search" placeholder="姓名、ID、战法、技能、称号、特性" aria-label="检索人物" />
        <select v-model="faction" aria-label="原表势力">
          <option value="">原表势力 · 全部</option>
          <option v-for="name in factions" :key="name">{{ name }}</option>
        </select>
        <select v-model="status" aria-label="登场状态">
          <option value="全部">全部年份</option><option>已登场</option><option>未登场</option>
        </select>
        <button type="button" @click="clear">重置</button>
      </div>
      <div ref="list" class="entries">
        <button v-for="p in rows" :key="p.id" type="button" aria-haspopup="dialog" @click="inspect(p.id)">
          <strong>{{ p.name }}</strong><small>#{{ p.id }} · {{ p.faction }}</small>
          <span :class="{ later: p.appearYear > year }">{{ appearance(p, year) }} · {{ p.appearYear }} 年</span>
        </button>
        <p v-if="!rows.length">未查到人物，请更换关键词或重置筛选。</p>
      </div>
      <div class="turn">
        <button type="button" :disabled="page === 1" @click="turn(page - 1)">上页</button>
        <span role="status">{{ matches.length }} / {{ people.length }} 人 · {{ page }} / {{ pages }} 页</span>
        <button type="button" :disabled="page === pages" @click="turn(page + 1)">下页</button>
      </div>
    </dialog>
    <dialog ref="portrait" class="portrait" aria-label="人物详情" @close="selected = undefined">
      <div class="head">
        <h2>{{ person?.name }} <small>#{{ selected }}</small></h2>
        <button type="button" @click="portrait?.close()">返回</button>
      </div>
      <template v-if="person">
        <p class="note">原版图鉴 · 非实时情报，不代表当前任职。</p>
        <p>{{ person.gender }} · {{ person.category }} · 原表势力：{{ person.faction }}</p>
        <p>生卒 {{ person.birthYear }}—{{ person.deathYear }} 年 · {{ person.appearYear }} 年登场</p>
        <strong>公元 {{ year }} 年 · {{ appearance(person, year) }}</strong>
        <dl class="stats">
          <div><dt>统率</dt><dd>{{ person.stats.leadership }}</dd></div>
          <div><dt>武力</dt><dd>{{ person.stats.might }}</dd></div>
          <div><dt>智力</dt><dd>{{ person.stats.intelligence }}</dd></div>
          <div><dt>政治</dt><dd>{{ person.stats.politics }}</dd></div>
          <div><dt>总和</dt><dd>{{ person.stats.total }}</dd></div>
        </dl>
        <dl class="traits">
          <dt>兵科适性</dt><dd>枪 {{ person.aptitude.spear }} · 骑 {{ person.aptitude.cavalry }} · 弓 {{ person.aptitude.bow }}</dd>
          <dt>相性</dt><dd>{{ person.compatibility ?? '未记载' }}</dd>
          <dt>战法</dt><dd>{{ person.tactic }}</dd>
          <dt>传授技能</dt><dd>{{ person.teachableSkill }}</dd>
          <dt>理想称号</dt><dd>{{ person.idealTitle ?? '未记载' }}</dd>
          <dt>重臣特性</dt><dd>{{ person.retainerTrait ?? '未记载' }}</dd>
        </dl>
      </template>
    </dialog>
  </template>
</template>

<style scoped>
dialog.folio, dialog.portrait {
  width: min(94vw, 900px); max-width: 94vw; max-height: 92dvh; margin: auto; padding: clamp(10px, 2vw, 22px);
  background: linear-gradient(120deg, #203b37, #142423); color: #f2e7cf; border: 4px double #c6a568;
  text-align: left; overflow-wrap: anywhere; overscroll-behavior: contain;
}
dialog::backdrop { background: #061311c9; }
dialog.folio[open] { display: flex; flex-direction: column; gap: 10px; height: min(92dvh, 800px); }
dialog.portrait { width: min(94vw, 420px); }
.head, .turn { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.head h2, .entries strong, .portrait strong, dt { color: #f1d190; }
.head small, .entries small { font: 14px/1.5 sans-serif; color: #d9c9ad; }
dialog .note { margin: 0; color: #e3d1ad; font-size: 14px; }
.portrait p { margin: 8px 0; }
.filters { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 6px; }
.filters :is(input,select) { min-width: 0; min-height: 44px; color: inherit; background: #101f1f; font: inherit; padding: 5px; border: 1px solid #9a8356; }
.entries { flex: 1; min-height: 96px; overflow: auto; display: grid; align-content: start; grid-template-columns: repeat(auto-fit,minmax(min(100%,180px),1fr)); gap: 8px; padding: 5px; }
.entries button { display: grid; text-align: left; background: #122824; border-left: 3px solid #b35c3f; }
.entries strong, .stats dd { font: bold 22px/1.4 var(--brush, serif); }
.entries span { font-size: 14px; color: #aedccb; }
.entries .later { color: #e5bc91; }
.stats { display: grid; grid-template-columns: repeat(5,1fr); text-align: center; padding: 10px 0; margin: 14px 0; border-block: 1px solid #897451; }
.traits { display: grid; grid-template-columns: 5em 1fr; gap: 6px; }
@media (max-width: 640px) {
  .filters { grid-template-columns: minmax(0,1.3fr) minmax(0,1fr) auto; }
  .filters input { grid-column: 1 / -1; }
  .entries { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 5px; }
  .entries button, .turn button, .filters button { padding: 5px; }
  .turn { font-size: 14px; }
}
</style>
