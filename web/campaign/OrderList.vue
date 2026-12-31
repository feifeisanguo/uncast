<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { Choice, Front } from '../campaign.ts';
import type { CampaignUI } from './useCampaign.ts';
import { previewRoute } from './itinerary.ts';
import { describe, initialAmount, orderIndex, orderLimit, quickAmounts, validAmount } from './orders.ts';
const props = defineProps<{ ui:CampaignUI; game:Front; choices:Choice[]; compact?:boolean; previewId?:string|undefined }>();
const emit=defineEmits<{preview:[id:string]}>();
const { editable, draft } = props.ui;
const active = computed(() => editable.value && props.ui.game.value?.window === props.game.window);
const rows = computed(() => props.choices.map(c => {
  const previous = draft.value[orderIndex(props.game, draft.value, c)];
  const selected = previous?.id === c.id;
  const amount = selected ? previous.amount : initialAmount(c);
  const full = !previous && draft.value.length >= orderLimit(props.game);
  const status = selected ? '已选 · 取消' : full ? '名额已满' : previous ? '替换' : '选择';
  const atlas=props.ui.table.value?.atlas;
  const route=atlas&&c.itinerary ? previewRoute(c,props.game,atlas) : undefined;
  return { c, route, selected, amount, status, disabled:!active.value || full, presets:quickAmounts(c) };
}));

const dialog = ref<HTMLDialogElement>();
const editing = ref('');
const input = ref<number>();
const current = computed(() => rows.value.find(row => row.c.id === editing.value));
async function edit(c: Choice, amount?: number) {
  editing.value = c.id;
  input.value = amount;
  await nextTick();
  if (current.value && !current.value.disabled) dialog.value?.showModal();
}
function apply() {
  const row = current.value;
  if (!row || row.disabled || !validAmount(row.c,input.value)) return;
  if (!row.selected || row.amount !== input.value) props.ui.choose(row.c.id,input.value);
  dialog.value?.close();
}
watch(() => props.game.window, () => dialog.value?.close());
watch(current, row => { if (!row || row.disabled) dialog.value?.close(); });
</script>
<template>
  <p v-if="!rows.length">当前选择下没有可用操作。</p>
  <article v-for="{c,route,selected,amount,status,disabled,presets} in rows" :key="game.window + ':' + c.id" class="order-row">
    <button type="button" class="action" :aria-pressed="selected" :disabled="disabled || !validAmount(c,amount)" @click="ui.choose(c.id,amount)">
      <strong>{{ compact ? c.name : describe(game,c) }}<template v-if="amount !== undefined"> × {{ amount }}</template></strong>
      <span>{{ compact && selected ? '✓ 已选' : status }}</span>
      <small v-if="c.hint">{{ c.hint }}</small>
    </button>
    <button v-if="route" type="button" class="route" :aria-pressed="previewId===c.id" @click="emit('preview',c.id)">
      {{ previewId===c.id ? '收起线路' : '沿图查看' }} · {{route.text}} · 路径成本 {{route.weeks}}
    </button>
    <div v-if="c.min !== undefined || c.max !== undefined" class="amounts" role="group" :aria-label="c.name + '数量'">
      <button v-for="n in presets" :key="n" type="button" :disabled="disabled" :aria-pressed="selected && amount === n" @click="ui.choose(c.id,n)">{{ n }}</button>
      <button type="button" :disabled="disabled" @click="edit(c,amount)">改数量</button>
    </div>
  </article>
  <dialog v-if="rows.some(r => r.c.min !== undefined || r.c.max !== undefined)" ref="dialog" class="quantity" aria-label="调整数量" @close="editing=''">
    <form v-if="current" @submit.prevent="apply">
      <strong>{{ describe(game,current.c) }}</strong>
      <label>数量 <input type="number" required autofocus inputmode="numeric" :min="current.c.min ?? 0" :max="current.c.max" :step="current.c.step ?? 1" :value="input" :disabled="current.disabled" @input="input=($event.target as HTMLInputElement).valueAsNumber"/></label>
      <small>{{ current.c.min ?? 0 }} 至 {{ current.c.max ?? '不限' }} · 步长 {{ current.c.step ?? 1 }}</small>
      <div class="amounts">
        <button type="button" @click="dialog?.close()">取消</button>
        <button type="submit" :disabled="current.disabled || !validAmount(current.c,input)">使用此数量</button>
      </div>
    </form>
  </dialog>
</template>
<style scoped>
.order-row { margin-block:5px; color:var(--sheet-ink,#332a20); overflow-wrap:anywhere; }
.order-row button,.quantity button,.quantity input { color:inherit; background:transparent; border:1px solid var(--sheet-line,#bcaa8a); padding:6px 8px; }
.order-row .action { display:grid; grid-template-columns:1fr auto; align-items:center; width:100%; text-align:left; gap:3px 6px; line-height:1.4; }
.order-row .route { width:100%; text-align:left; border-top:0; color:#205247; font-size:13px; }
.action span,.amounts { font-size:13px; }
.action small { grid-column:1 / -1; font-weight:normal; color:var(--sheet-ink,#332a20); }
.order-row button[aria-pressed=true],.order-row button:not(:disabled):hover { color:var(--sheet-red,#883423); border-color:currentColor; background:#a23c2010; }
.amounts { display:flex; flex-wrap:wrap; gap:4px; margin-top:4px; }
.amounts button { flex:1 auto; min-width:44px; }
dialog.quantity { color:var(--sheet-ink,#332a20); background:#faf2de; border:1px solid var(--sheet-line,#bcaa8a); padding:16px; width:min(310px,88vw); }
.quantity form { display:grid; gap:8px; }
.quantity input { width:70%; font-size:16px; }
</style>
