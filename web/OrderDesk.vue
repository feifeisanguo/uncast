<script setup lang="ts">
import { computed, inject, nextTick, ref, useTemplateRef } from 'vue';
import { canMaintain, canSend, description, deskFeedback, stock, week, type Submission } from './composables/useRelief.ts';
import type { ReliefOrder, ReliefView } from './contract.ts';

const props = defineProps<{
  view: ReliefView;
  busy: boolean;
  unavailable: boolean;
  canReview: boolean;
  pending: Submission | undefined;
  draft: ReliefOrder | undefined;
}>();
const editing = defineModel<boolean>('editing', { required: true });
const emit = defineEmits<{
  refresh: [];
  review: [];
  month: [];
  stage: [amount: number | null];
  remove: [];
}>();
const feedback = inject(deskFeedback, ref(''));
const heading = useTemplateRef<HTMLElement>('heading');
const editButton = useTemplateRef<HTMLButtonElement>('editButton');
const summary = useTemplateRef<HTMLElement>('summary');
const input = useTemplateRef<HTMLInputElement>('input');
const maintainButton = useTemplateRef<HTMLButtonElement>('maintainButton');
const reviewButton = useTemplateRef<HTMLButtonElement>('reviewButton');
const writable = computed(() => !props.unavailable && !props.pending && !props.busy);
const available = computed(() => writable.value && canSend(props.view));
const maintain = computed(() => writable.value && canMaintain(props.view));
const quantity = ref('');
const invalid = ref('');
let composing = false;

async function edit(): Promise<void> {
  if (!available.value) return;
  composing = false;
  invalid.value = '';
  quantity.value = props.draft?.amount?.toString() ?? '';
  editing.value = true;
  await nextTick();
  input.value?.focus();
  input.value?.select();
}

function enter(): void {
  if (props.busy || props.unavailable || props.view.frozen) return;
  if (editing.value) input.value?.focus();
  else if (props.draft || props.pending) reviewButton.value?.focus();
  else if (available.value) void edit();
  else maintainButton.value?.focus();
}

defineExpose({ enter });

function cancel(): void {
  editing.value = false;
  void nextTick(() => (editButton.value ?? heading.value)?.focus());
}

function remove(): void {
  emit('remove');
  void nextTick(() => heading.value?.focus());
}

function stage(amount: number | null): void {
  if (amount === null ? !maintain.value : !available.value) return;
  emit('stage', amount);
  void nextTick(() => summary.value?.focus());
}

function stageQuantity(): void {
  if (composing || !editing.value || !available.value) return;
  const amount = Number(quantity.value);
  if (!/^\d+$/.test(quantity.value) || !Number.isSafeInteger(amount) || amount < 1 || amount > props.view.maxAmount) {
    invalid.value = `调粮数量有误，请输入 1 至 ${props.view.maxAmount} 的整数。`;
    input.value?.focus();
    return;
  }
  stage(amount);
}

function keydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || composing || event.repeat || event.keyCode === 229 || !editing.value || !available.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    cancel();
  }
  if (event.key === 'Enter' && event.target === input.value) {
    event.preventDefault();
    stageQuantity();
  }
}

function openSheet(event: MouseEvent, panel: 'review' | 'month'): void {
  // Make the trigger the native dialog's return target even on pointer activation.
  (event.currentTarget as HTMLButtonElement).focus();
  if (panel === 'month') emit('month');
  else emit('review');
}

</script>

<template>
  <section id="desk" @keydown="keydown" tabindex="-1" aria-labelledby="desk-title">
    <div class="line">
      <h2 id="desk-title" ref="heading" tabindex="-1">{{ view.closed ? '月末复盘' : '本周令笺' }}</h2>
      <span>本席 · {{ week(view.week) }}{{ view.closed ? '末' : '' }}</span>
    </div>
    <p v-if="feedback || busy" role="status">{{ feedback || '正在核对局势…' }}</p>
    <p v-if="pending" class="summary">原请求 · {{ week(pending.week) }} · {{ description(pending.body) }}</p>
    <p v-else-if="draft" ref="summary" class="summary" tabindex="-1">
      {{ description(draft) }}
      <small>草稿 · 未送交<template v-if="draft.amount !== null"> · 拟用 {{ draft.amount }} 粮 · 费用待核算</template></small>
    </p>
    <template v-if="busy || view.frozen || unavailable || pending">
      <template v-if="view.frozen">
        <p v-if="view.reports.length === 4">第四周已发布，月末封账暂停。四份周报仍可查阅，不能改令或另开新局。</p>
        <p v-else>结算暂停 · 本周输入已锁定，结果待核。仅可查阅已发布的记录。</p>
      </template>
      <p v-else-if="unavailable">{{ pending ? '提交结果未知。' : '' }}暂时只读，显示上次记录。请先核对局势。</p>
      <p v-else-if="pending && !busy && !pending.blocked">结果未知 · 仅可核对原请求，不可另拟。</p>
      <div v-if="!busy" class="actions">
        <button data-action="refresh" @click="emit('refresh')">核对局势</button>
        <button v-if="view.closed" data-action="month" aria-haspopup="dialog" @click="openSheet($event, 'month')">查看月报</button>
        <button v-if="pending && canReview" ref="reviewButton" data-action="review"
          aria-haspopup="dialog" @click="openSheet($event, 'review')">核对原请求</button>
      </div>
    </template>
    <template v-else-if="view.closed">
      <p>本月已结。周报按周记载，已发布的周令不能更改。</p>
      <div class="actions">
        <button class="primary" data-action="month" aria-haspopup="dialog" @click="openSheet($event, 'month')">查看月报</button>
        <button data-action="new" aria-haspopup="dialog" @click="openSheet($event, 'review')">另开新局</button>
      </div>
    </template>
    <template v-else-if="editing && available">
      <div class="line route"><b>A 城 → C 城</b><span>A 城账面仓粮 {{ stock(view, 'A') }} · 费用待核算</span></div>
      <div class="line">
        <label for="amount">调粮数量</label>
        <input id="amount" ref="input" v-model="quantity" type="text" inputmode="numeric" autocomplete="off"
          aria-describedby="range invalid" :aria-invalid="invalid ? 'true' : undefined" @input="invalid = ''"
          @compositionstart="composing = true" @compositionend="composing = false">
        <span id="range">1 至 {{ view.maxAmount }} 粮，限整数</span>
      </div>
      <p id="invalid" role="alert" aria-atomic="true">{{ invalid }}</p>
      <div class="actions">
        <button class="primary" data-action="stage" @click="stageQuantity">{{ draft ? '确认更动' : '加入令笺' }}</button>
        <button data-action="cancel" @click="cancel">取消</button>
      </div>
    </template>
    <div v-else-if="draft" class="actions">
      <button v-if="canReview" ref="reviewButton" class="primary" data-action="review" aria-haspopup="dialog" @click="openSheet($event, 'review')">核对周令</button>
      <button v-if="draft.amount !== null && available" ref="editButton" data-action="edit" @click="edit">修改</button>
      <button data-action="remove" @click="remove">移除</button>
    </div>
    <template v-else>
      <p v-if="available">从 A 城调粮至 C 城<template v-if="maintain">，或本周不发新令</template>。</p>
      <p v-else>{{ maintain ? '本周不能调粮，可维持现状。' : '本席暂无可用周令。' }}</p>
      <div v-if="available || maintain" class="actions">
        <button v-if="available" ref="editButton" class="primary" data-action="edit" @click="edit">筹粮</button>
        <button v-if="maintain" ref="maintainButton" data-action="maintain" @click="stage(null)">维持现状</button>
      </div>
    </template>
  </section>
</template>
