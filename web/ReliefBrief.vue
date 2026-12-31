<script setup lang="ts">
import { computed } from 'vue';
import type { ReliefView } from './contract.ts';
import type { ReliefBriefState } from './composables/reliefBrief.ts';
import { stock, week } from './composables/useRelief.ts';
import { reliefRoleLabel } from './roles.ts';
import SupplyStatus from './SupplyStatus.vue';

const props = defineProps<{ view: ReliefView | undefined; state: ReliefBriefState; selected: string }>();
const emit = defineEmits<{ select: [id: string]; read: [week: number | 'month']; desk: []; refresh: [] }>();
const labels = {
  edit: '去筹粮', quantity: '继续填写', maintain: '前往令笺', draft: '回到令笺', pending: '查看原请求',
  week: '最近周报', month: '查看月报', fresh: '前往新局确认', refresh: '核对局势',
};
const last = computed(() => props.view?.reports.at(-1));
const busy = computed(() => props.state.phase === 'busy');
const places = computed(() => {
  const v = props.view;
  if (!v) return [];
  return [v.duty.to, v.duty.from].map(id => ({ id, grain: stock(v, id) })).filter(p => p.grain !== undefined);
});

function read(event: MouseEvent, detail: number | 'month'): void {
  (event.currentTarget as HTMLButtonElement).focus();
  emit('read', detail);
}

function proceed(event: MouseEvent): void {
  const action = props.state.action;
  if (action === 'month') read(event, 'month');
  else if (action === 'week') {
    if (last.value) read(event, last.value.week);
  } else if (action === 'refresh') emit('refresh');
  else if (action) emit('desk');
}
</script>

<template>
  <section id="brief" aria-labelledby="brief-title" :data-phase="state.phase">
    <div class="task">
      <h2 id="brief-title">当前要事<span v-if="view">{{ reliefRoleLabel(view.identity.role) }} · C 城军粮</span></h2>
      <p>{{ state.title }}</p>
    </div>
    <div v-if="view" class="stores">
      <span>{{ view.closed ? '月末' : last ? `${week(last.week)}末` : '开局' }}仓粮</span>
      <button v-for="place in places" :key="place.id" type="button" :disabled="busy" aria-controls="city"
        :aria-pressed="selected === place.id" :aria-label="`查看 ${place.id} 城城情，仓粮 ${place.grain}`"
        @click="emit('select', place.id)">{{ place.id }} 城 <b>{{ place.grain }}</b> ›</button>
    </div>
    <div v-if="view" class="source">
      <template v-if="last">
        <div><b>{{ week(last.week) }}</b> · 需粮 {{ last.need }}　实领 {{ last.paid }}　<SupplyStatus :report="last"/></div>
        <span>运输记录 · 发运 {{ last.dispatched.length }} 笔　到达 {{ last.delivered.length }} 笔</span>
        <button v-if="state.action !== 'week'" type="button" :disabled="busy" aria-haspopup="dialog"
          :aria-label="`查看${week(last.week)}正式周报`" @click="read($event, last.week)">周报 ›</button>
      </template>
      <template v-else>
        <div>C 城在列 {{ view.garrison.troopCount }} 人 · 士气 {{ view.garrison.morale }}</div>
        <span>尚无周报，库存不代表实领。</span>
      </template>
    </div>
    <button v-if="state.action" type="button" class="primary" :data-brief="state.action"
      :aria-haspopup="state.action === 'month' || state.action === 'week' ? 'dialog' : undefined"
      @click="proceed">{{ labels[state.action] }}</button>
  </section>
</template>

<style scoped>
#brief {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  align-items: center;
  gap: 8px clamp(12px, 2vw, 36px);
  margin-bottom: 12px;
  padding: 10px clamp(12px, 1.4vw, 28px);
  background: linear-gradient(105deg, #334a41, #1c302d 42%, #192825);
  border: 1px solid var(--rule);
  border-left: 4px solid var(--bronze);
  box-shadow: inset 0 1px #ffe3a71c, 0 3px 8px #0002;
  font-size: 14px;
  overflow-wrap: anywhere;
}
h2 { color: #f3d191; font-size: 18px; }
h2 span { margin-left: 12px; font: 14px/1.5 'Microsoft YaHei', sans-serif; letter-spacing: normal; }
p { font-size: 16px; font-weight: bold; }
span { color: var(--muted); }
.stores { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.stores button, .source button { border-color: #998057; padding: 4px 10px; }
.stores button[aria-pressed=true] { color: var(--ink); background: var(--paper); border-color: var(--bronze); }
.stores b { font: bold 19px Georgia, serif; padding-inline: 4px; }
.source { display: grid; grid-template-columns: auto auto; align-items: center; column-gap: 12px; }
.source span { grid-column: 1; }
.source button { grid-column: 2; grid-row: 1 / 3; color: #f3d191; }
.primary { grid-column: -2; font-size: 16px; font-weight: bold; }
@media (max-width: 1100px) {
  #brief { grid-template-columns: 1fr auto; gap: 6px 12px; margin-bottom: 8px; }
  .primary { grid-row: 1; justify-self: end; }
  .source { grid-column: 2; justify-self: end; }
}
@media (max-width: 720px) {
  #brief { padding: 10px; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
  .source, .stores { grid-column: 1 / -1; justify-self: stretch; }
  .stores { gap: 6px; }
  .stores button { flex: 1; padding-inline: 4px; }
  .source { grid-template-columns: minmax(0, 1fr) auto; column-gap: 6px; }
  .primary { padding-inline: 10px; }
  h2 span { display: inline-block; margin-left: 6px; font-size: 13px; }
  p { font-size: 15px; }
}
</style>
