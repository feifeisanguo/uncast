<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Front } from '../campaign.ts';
import type { CampaignUI } from './useCampaign.ts';
import { describe, orderLimit, stages } from './orders.ts';
const props = defineProps<{ ui:CampaignUI; game:Front; seatName:string }>();
const { draft, editable, ready, busy, uncertain, seconds, table } = props.ui;
const dialog = ref<HTMLDialogElement>();
const review = ref('');
const expanded = ref(false);
const lines = computed(() => draft.value.map(o => {
  const choice = props.game.choices.find(c => c.id === o.id);
  return { id:o.id, text:(choice ? describe(props.game, choice) : '已失效') + (o.amount === undefined ? '' : ' × ' + o.amount) };
}));
const expired = computed(() => table.value?.multiplayer && seconds.value <= 0);
const available = computed(() => ready.value && props.game.window === props.ui.game.value?.window);
const empty = computed(() => {
  switch (props.game.phase) {
    case 'choice': return '命途须择一';
    case 'battle': return '不另下手令，沿用有效方针；无方针则维持';
    case 'week': return '维持现状，不下达新周令';
    default: return '维持现状，不下达新月令';
  }
});
const confirmText = computed(() => {
  switch (props.game.phase) {
    case 'week': return '确认并结束本周';
    case 'month': return '确认并锁定月令';
    case 'battle': return '确认并锁定战术';
    default: return '确认并锁定命途';
  }
});
// Choice IDs are reused across windows. Invalidate even a same-length replacement.
const snapshot = computed(() => JSON.stringify([table.value?.code, table.value?.seat, props.game.window, props.game.phase, lines.value]));
function reviewAll() {
  if (!available.value) return;
  review.value = snapshot.value;
  dialog.value?.showModal();
}
function submit(single: boolean) {
  if (!available.value || (single ? lines.value.length !== 1 : review.value !== snapshot.value)) return;
  dialog.value?.close();
  props.ui.lock(props.game.window);
}
watch([snapshot, available], () => {
  if (!available.value || !lines.value.length) expanded.value = false;
  review.value = '';
  dialog.value?.close();
});
</script>
<template>
  <div class="ledger">
    <p v-if="game.phase === 'end'">战局已终</p>
    <p v-else-if="game.phase === 'paused'">战局暂停 · 等待恢复</p>
    <p v-else-if="game.locked || game.phase === 'waiting'" role="status">{{ game.locked ? '本席已锁定 · 等待裁定' : '等待下一轮' }}</p>
    <p v-else-if="expired || uncertain" role="status">{{ uncertain ? '同步原局后再操作' : '时间已到，等待同步' }}</p>
    <template v-else>
      <div v-if="expanded" class="slips">
        <div v-for="line in lines" :key="line.id" class="slip">
          <span>{{ line.text }}</span><button type="button" :disabled="!editable" @click="ui.remove(line.id)">移除</button>
        </div>
      </div>
      <div class="lock">
        <button type="button" class="summary" :aria-expanded="expanded" :disabled="!lines.length || !editable" @click="expanded=!expanded">
          <small>{{ seatName }} · {{ stages[game.phase] }} · 已选 {{ lines.length }}/{{ orderLimit(game) }} {{ lines.length ? (expanded ? '收起' : '查看') : '' }}</small>
          <strong v-if="lines.length === 1">{{ lines[0]!.text }}</strong>
          <strong v-else-if="!lines.length">{{ empty }}</strong>
        </button>
        <div class="finish">
          <button v-if="lines.length === 1" :key="snapshot" type="button" class="primary order-seal" :disabled="!available" @click="submit(true)">{{ busy ? '提交中…' : confirmText }}</button>
          <button v-else type="button" :disabled="!available" @click="reviewAll">{{ busy ? '提交中…' : lines.length ? '核对已选' : game.phase === 'choice' ? '请先选择' : game.phase === 'battle' ? '不另下手令' : '本次维持' }}</button>
          <small v-if="lines.length === 1">本席锁定后不可改</small>
        </div>
      </div>
    </template>
    <dialog ref="dialog" aria-label="核对本次选择">
      <strong>{{ seatName }} · {{ stages[game.phase] }} · 已选 {{ lines.length }} 项</strong>
      <div class="review">
        <p v-for="line in lines" :key="line.id">{{ line.text }}</p>
        <p v-if="!lines.length">{{ empty }}。本次不提交任何命令。</p>
      </div>
      <p>确认后，本席本次全部选择将锁定，不可更改。</p>
      <div class="actions">
        <button type="button" autofocus @click="dialog?.close()">返回修改</button>
        <button type="button" class="primary order-seal" :disabled="!available || review !== snapshot" @click="submit(false)">{{ confirmText }}</button>
      </div>
    </dialog>
  </div>
</template>
<style scoped>
.ledger { color:var(--sheet-ink,#332a20); border-top:1px solid var(--sheet-line,#bcaa8a); padding:6px 9px; font-size:14px; overflow-wrap:anywhere; }
.ledger p { margin:6px 0; }
.lock,.slip,.actions { display:flex; align-items:center; justify-content:space-between; gap:6px; }
.slips { max-height:22dvh; overflow-y:auto; }
.slip { border-bottom:1px dotted var(--sheet-line,#bcaa8a); padding-block:3px; }
.ledger button { display:inline-flex; justify-content:center; align-items:center; text-align:center; writing-mode:horizontal-tb; color:inherit; background:transparent; padding:5px 8px; border:1px solid var(--sheet-line,#bcaa8a); }
.ledger .summary { flex:1; flex-direction:column; min-width:0; padding:3px; border:0; line-height:1.45; }
.ledger .summary:disabled { opacity:1; }
.summary strong,.ledger small { display:block; }
.ledger small { font-size:12px; }
.finish,.slip button { flex:none; text-align:center; }
.ledger .order-seal { background:var(--sheet-red,#883423); color:#fff9ed; white-space:nowrap; }
.finish small { margin-top:2px; color:var(--sheet-red,#883423); }
.ledger dialog { background:#faf2de; color:var(--sheet-ink,#332a20); padding:16px; width:min(360px,90vw); border:2px solid var(--sheet-line,#bcaa8a); }
.review { max-height:42dvh; overflow-y:auto; border-block:1px solid var(--sheet-line,#bcaa8a); margin-block:10px; }
.actions { flex-wrap:wrap; }
</style>
