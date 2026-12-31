<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';
import { description, stock, useRelief, week } from './composables/useRelief.ts';
import GameHelp from './GameHelp.vue';
import GarrisonFigures from './GarrisonFigures.vue';
import OrderDesk from './OrderDesk.vue';
import SupplyStatus from './SupplyStatus.vue';
import WeekReports from './WeekReports.vue';
import WorldMap from './WorldMap.vue';

const { view, selected, editing, draft, pending, review, busy, unavailable, expired, notice, stage, refresh, submit, startFresh } = useRelief();
const date = computed(() => {
  const v = view.value;
  if (expired.value) return '会话失效 · 只读';
  if (v?.frozen) return '结算暂停 · 只读';
  if (unavailable.value && !busy.value) return '待核对 · 只读';
  if (pending.value) return '周令待核对';
  if (!v) return '读局中';
  return v.closed ? '本月已结' : `${week(v.week)} · 本周下令`;
});
const last = computed(() => view.value?.reports.at(-1));
const grain = computed(() => view.value && stock(view.value, selected.value));
const order = computed(() => review.value && 'id' in review.value.body ? review.value.body : undefined);
const city = useTemplateRef<HTMLElement>('city');
const status = useTemplateRef<HTMLElement>('status');
let helpOrigin: HTMLElement | undefined;
const sheet = useTemplateRef<HTMLDialogElement>('sheet');
const helpButton = useTemplateRef<HTMLButtonElement>('help');
const helpOpen = ref(false);
type Panel = 'review' | 'month' | 'fresh' | number;
const panel = ref<Panel>();

function openHelp(): void {
  if (busy.value || helpOpen.value || panel.value !== undefined || sheet.value?.open) return;
  helpOrigin = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
    ? document.activeElement : helpButton.value ?? undefined;
  helpOpen.value = true;
}

async function closeHelp(): Promise<void> {
  if (!helpOpen.value) return;
  helpOpen.value = false;
  await nextTick();
  (helpOrigin?.isConnected ? helpOrigin : helpButton.value)?.focus({ preventScroll: true });
  helpOrigin = undefined;
}

async function select(id: string): Promise<void> {
  if (busy.value || !view.value || stock(view.value, id) === undefined) return;
  selected.value = id;
  await nextTick();
  city.value?.focus();
}

async function show(panelToOpen: Panel): Promise<void> {
  if (busy.value || helpOpen.value || panel.value !== undefined) return;
  if (panelToOpen === 'fresh' ? !expired.value : !view.value) return;
  if (panelToOpen === 'review' && !review.value) return;
  if (panelToOpen === 'month' && !view.value?.closed) return;
  panel.value = panelToOpen;
  await nextTick();
  sheet.value?.showModal();
}

function closeSheet(): void {
  sheet.value?.close();
  // The native close event is queued. Allow an immediate reopen without
  // letting the old event dismiss the new panel.
  panel.value = undefined;
}

async function confirm(): Promise<void> {
  if (busy.value || !sheet.value?.open || (panel.value !== 'review' && panel.value !== 'fresh')) return;
  const fresh = panel.value === 'fresh';
  closeSheet();
  if (fresh) await startFresh();
  else await submit();
  await nextTick();
  status.value?.focus();
}

async function reload(): Promise<void> {
  if (busy.value || sheet.value?.open) return;
  await refresh();
  await nextTick();
  if (document.activeElement === document.body) status.value?.focus();
}

function keydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.key !== 'F1' || event.isComposing || event.keyCode === 229 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (!event.repeat) openHelp();
}

onMounted(() => {
  document.addEventListener('keydown', keydown);
  void refresh();
});
onBeforeUnmount(() => document.removeEventListener('keydown', keydown));
</script>

<template>
  <a class="skip" href="#desk">跳到本周令笺</a>
  <a class="skip" href="#roster">跳到城池列表</a>
  <a class="skip" href="#chronicle">跳到正式周报</a>
  <header class="mast">
    <div class="identity"><span class="seal">未落</span><h1>孤城待援</h1><span class="edition">单机教学局</span></div>
    <div class="date" id="date">{{ date }}</div>
    <div class="mast-actions">
      <button id="help" ref="help" type="button" aria-haspopup="dialog" aria-keyshortcuts="F1"
        title="玩法与操作说明（F1）" :disabled="busy" @click="openHelp">说明</button>
      <button v-if="!expired" id="refresh" type="button" :disabled="busy" @click="reload">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11A8 8 0 1 0 18 18M20 4V11H13" fill="none" stroke="currentColor" stroke-width="2"/></svg>
        核对局势
      </button>
    </div>
  </header>
  <div id="notice" ref="status" role="status" aria-live="polite" tabindex="-1">{{ notice }}</div>
  <main>
    <WorldMap :cities="view?.cities ?? []" :selected="selected" @select="select"/>
    <aside aria-label="城情与周令">
      <section id="city" ref="city" tabindex="-1" aria-label="城情">
        <template v-if="view && grain !== undefined">
          <div class="line">
            <span class="kicker">本席城情</span>
            <span>{{ view.closed ? '月末记录' : last ? `${week(last.week)}末` : '开局记录' }}</span>
          </div>
          <h2><span>{{ selected }} 城</span>{{ selected === 'C' ? '守军粮情' : '城库记录' }}</h2>
          <div class="stock">
            <svg viewBox="0 0 26 26" aria-hidden="true"><use href="#grain"/></svg>
            仓粮 <b>{{ grain }}</b><span v-if="grain === 0">仓中无余粮</span>
          </div>
          <template v-if="selected === 'C'">
            <GarrisonFigures :garrison="view.garrison"/>
            <p v-if="last" class="record">{{ week(last.week) }}　需粮 {{ last.need }} · 实领 {{ last.paid }}　<SupplyStatus :report="last"/></p>
            <p v-else class="record">仓粮是库存，是否欠付要看周报中的需粮与实领。</p>
          </template>
          <template v-else>
            <p v-if="selected === 'A'">本局可从此城调粮。</p>
            <button v-if="stock(view, 'C') !== undefined" data-city="C" @click="select('C')">查看 C 城守军粮情</button>
          </template>
        </template>
        <p v-else-if="view">暂无获准城情。</p>
      </section>
      <section v-if="expired" id="desk" tabindex="-1" aria-labelledby="expired-title">
        <h2 id="expired-title">原教学局已失效</h2>
        <p>服务已重启或会话已过期，无法恢复原局。不会自动重发周令。</p>
        <button type="button" class="primary" :disabled="busy" aria-haspopup="dialog" data-action="fresh" @click="show('fresh')">开始新教学局</button>
      </section>
      <OrderDesk v-else-if="view" v-model:editing="editing" :view="view" :busy="busy" :unavailable="unavailable"
        :pending="pending" :draft="draft" @stage="stage" @remove="draft = undefined" @refresh="reload"
        @month="show('month')" @review="show('review')"/>
    </aside>
  </main>
  <WeekReports v-if="view" :view="view" :can-order="!busy && !pending && !unavailable" @read="show"/>
  <dialog id="sheet" ref="sheet" aria-labelledby="dialog-title" @close="!sheet?.open && (panel = undefined)">
    <template v-if="panel === 'fresh' && expired">
      <h2 id="dialog-title">确认从第一周重新开始？</h2>
      <p>这会建立一个独立的新局，旧记录和草稿不会带入。</p>
      <div class="actions">
        <button data-action="close" autofocus @click="closeSheet">返回</button>
        <button data-action="confirm-fresh" class="primary" @click="confirm">确认新开</button>
      </div>
    </template>
    <template v-else-if="view && panel === 'review' && review">
      <h2 id="dialog-title">{{ order ? '核对本周令笺' : '另开新局' }}</h2>
      <p>本席 · {{ week(view.week) }}{{ view.closed ? '末' : '下令窗口' }}</p>
      <template v-if="order">
        <h3>{{ description(order) }}</h3>
        <p v-if="order.amount !== null">A 城仓粮 {{ stock(view, 'A') }} · 拟用 {{ order.amount }} · 费用待核算</p>
        <p>提交将锁定本席整份周令并结算本周，不能撤回。</p>
      </template>
      <p v-else>本局的月报将被新局替换，无法返回。</p>
      <p v-if="pending">上次结果未知，仍在原窗口。仅可再次核对局势，或原样重试。</p>
      <div class="actions">
        <button data-action="close" autofocus @click="closeSheet">{{ order && !pending ? '返回令笺' : '返回' }}</button>
        <button class="primary" data-action="submit" @click="confirm">{{ pending ? '原样重试' : order ? '确认提交周令' : '确认另开新局' }}</button>
      </div>
    </template>
    <template v-else-if="view && (panel === 'month' || typeof panel === 'number')">
      <WeekReports :view="view" :detail="panel"/>
      <button data-action="close" autofocus @click="closeSheet">返回沙盘</button>
    </template>
  </dialog>
  <GameHelp v-if="helpOpen" :open="helpOpen" @close="closeHelp"/>
</template>
