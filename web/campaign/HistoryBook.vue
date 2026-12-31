<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { historyRows, type HistorySection, type HistoryView } from '../history.ts';

const props = defineProps<{ history: HistoryView }>();
const fit = computed(()=>props.history.aptitudeValues??{S:'S',A:'A',B:'B',C:'C'});
const book = ref<HTMLDialogElement>();
const detail = ref<HTMLDialogElement>();
const list = ref<HTMLElement>();
const sections: HistorySection[] = ['在世', '本军', '已故', '年表'];
const section = ref<HistorySection>('在世');
const query = ref('');
const rows = computed(() => historyRows(props.history, section.value, query.value));
const page = ref(1);
const size = 24;
const pages = computed(() => Math.max(1, Math.ceil(rows.value.length / size)));
const entries = computed(() => rows.value.slice((page.value - 1) * size, page.value * size));
const selected = ref<number>();
const person = computed(() => props.history.people.find(p => p.id === selected.value));
const result = (value: boolean | null) => value === null ? '待结算' : value ? '已达成' : '未达成';

function turn(to: number) {
  page.value = to;
  if (list.value) list.value.scrollTop = 0;
}
function inspect(id: number) {
  selected.value = id;
  if (!detail.value?.open) detail.value?.showModal();
  if (detail.value) detail.value.scrollTop = 0;
}
watch([query, section, () => props.history.year], () => turn(1));
watch(pages, n => { if (page.value > n) turn(n); });
watch(person, p => { if (!p) detail.value?.close(); });
</script>

<template>
  <button type="button" aria-haspopup="dialog" @click="book?.showModal()">人物志</button>
  <dialog ref="book" class="history" aria-label="人物志">
    <div class="head">
      <h2>人物志 <small>{{ history.year }} 年 · {{ history.ruler }}</small></h2>
      <button type="button" @click="book?.close()">合卷</button>
    </div>
    <p v-if="history.goal">当前志向 · {{ history.goal.title }}　{{ history.goal.path }} {{ Math.min(history.goal.rank,history.goal.required) }}/{{ history.goal.required }}</p>
    <small>本席成绩 · 个人志愿{{ result(history.results.personal) }} · 势力目标{{ result(history.results.faction) }}</small>
    <div class="filters">
      <input v-model="query" type="search" placeholder="姓名、编号、战法、特技、威名、特性" aria-label="检索人物" />
      <button v-for="tab in sections" :key="tab" type="button" :aria-pressed="section === tab" @click="section = tab">{{ tab }}</button>
    </div>
    <small>仅收录本局已登场人物与已记载的交接。查阅不授予任用或接手权限。</small>
    <div ref="list" class="entries" :class="{ timeline: section === '年表' }">
      <button v-for="{person: p, year, month} in entries" :key="`${p.id}:${month}`" type="button" aria-haspopup="dialog" @click="inspect(p.id)">
        <strong>{{ p.name }} <small>#{{ p.id }}</small></strong>
        <span v-if="month && p.death" class="past">
          {{ year }} 年 {{ month }} 月 · {{ p.death.cause }} · {{ p.death.successor ? p.death.successor.name + ' 接任' : '无接任记载' }}
        </span>
        <span v-else-if="section === '年表'">{{ year }} 年 · 登场</span>
        <template v-else>
          <span>{{ p.ruler ? '主公 · ' : '' }}{{ p.commander ? '本军主将 · ' : '' }}{{ year }} 年登场</span>
          <small>{{ p.tactic }} · {{ p.teachableSkill }}</small>
        </template>
      </button>
      <p v-if="!entries.length">{{ query.trim() ? '未查到人物，请更换关键词或分卷。' : '本卷暂无记载。' }}</p>
    </div>
    <div class="turn">
      <button type="button" :disabled="page === 1" @click="turn(page - 1)">上页</button>
      <span role="status">{{ rows.length }} {{ section === '年表' ? '条' : '人' }} · {{ page }} / {{ pages }} 页</span>
      <button type="button" :disabled="page === pages" @click="turn(page + 1)">下页</button>
    </div>
  </dialog>
  <dialog ref="detail" class="biography" aria-label="人物履历" @close="selected = undefined">
    <div class="head">
      <h2>{{ person?.name }} <small>#{{ selected }}</small></h2>
      <button type="button" @click="detail?.close()">返回</button>
    </div>
    <template v-if="person">
      <h3>本局履历</h3>
      <p>{{ person.birthYear }} 年出生 · {{ person.appearYear }} 年登场</p>
      <p v-if="person.death" class="past">
        {{ person.death.year }} 年 {{ person.death.month }} 月已故 · 死因：{{ person.death.cause }}<br />
        <button v-if="person.death.successor" type="button" @click="inspect(person.death.successor.id)">
          查阅接任人 · {{ person.death.successor.name }} #{{ person.death.successor.id }}
        </button>
        <span v-else>无接任记载</span>
      </p>
      <p v-else>在世{{ person.ruler ? ' · 现任主公' : '' }}{{ person.commander ? ' · 本军主将' : '' }}</p>
      <p v-if="person.titles.length">已获称号 · {{ person.titles.join('、') }}</p>
      <h3>名录专长</h3>
      <dl class="stats">
        <div><dt>统率</dt><dd>{{ person.stats.leadership }}</dd></div>
        <div><dt>武力</dt><dd>{{ person.stats.might }}</dd></div>
        <div><dt>智力</dt><dd>{{ person.stats.intelligence }}</dd></div>
        <div><dt>政治</dt><dd>{{ person.stats.politics }}</dd></div>
        <div><dt>总和</dt><dd>{{ person.stats.total }}</dd></div>
      </dl>
      <dl class="traits">
        <dt>兵科适性</dt><dd>枪 {{ fit[person.aptitude.spear] }} · 骑 {{ fit[person.aptitude.cavalry] }} · 弓 {{ fit[person.aptitude.bow] }}</dd>
        <dt>战法</dt><dd>{{ person.tactic }}</dd>
        <dt>传授特技</dt><dd>{{ person.teachableSkill }}</dd>
        <dt>理想威名</dt><dd>{{ person.idealTitle ?? '未记载' }}</dd>
        <dt>重臣特性</dt><dd>{{ person.retainerTrait ?? '未记载' }}</dd>
      </dl>
    </template>
  </dialog>
</template>

<style scoped>
dialog.history, dialog.biography {
  width:min(94vw,900px); max-width:94vw; max-height:92dvh; margin:auto; padding:clamp(10px,2vw,22px);
  text-align:left; overflow-wrap:anywhere; overscroll-behavior:contain; background:linear-gradient(120deg,#203b37,#142423);
}
dialog.history[open] { display:flex; flex-direction:column; gap:10px; height:min(92dvh,800px); }
dialog.history > * { margin:0; }
dialog.biography { width:min(94vw,440px); }
.biography p { margin:6px 0; }
.head, .turn { display:flex; align-items:center; justify-content:space-between; gap:6px; }
.head button { flex:none; }
.head small { font:14px/1.5 sans-serif; letter-spacing:normal; }
.filters { display:grid; grid-template-columns:minmax(0,1fr) repeat(4,auto); gap:6px; }
.entries { flex:1; min-height:100px; overflow:auto; display:grid; align-content:start; grid-template-columns:repeat(auto-fit,minmax(min(100%,185px),1fr)); gap:8px; padding:5px; }
.entries button { display:grid; text-align:left; background:#122824; border-left:3px solid #b35c3f; }
.entries strong, .stats dd { font:bold 22px/1.4 var(--brush); }
.entries span { font-size:14px; color:#aedccb; }
.entries .past, .past { color:#e5bc91; }
.timeline { grid-template-columns:1fr; }
.timeline button { grid-template-columns:minmax(8em,1fr) 3fr; align-items:center; }
.stats { display:grid; grid-template-columns:repeat(5,1fr); text-align:center; padding:10px 0; border-block:1px solid var(--line); }
.traits { display:grid; grid-template-columns:5em 1fr; gap:6px; }
dt { color:var(--gold); }
@media (max-width:640px) {
  .filters { grid-template-columns:repeat(4,minmax(0,1fr)); }
  .filters input { grid-column:1/-1; }
  .entries:not(.timeline) { grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px; }
  .timeline button { grid-template-columns:1fr; }
  .entries button, .turn button, .filters button { padding:5px; }
  .turn { font-size:14px; }
}
</style>
