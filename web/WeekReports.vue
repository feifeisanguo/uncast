<script setup lang="ts">
import { computed } from 'vue';
import type { ReliefView } from './contract.ts';
import { stock, week } from './composables/useRelief.ts';
import GarrisonFigures from './GarrisonFigures.vue';
import SupplyStatus from './SupplyStatus.vue';

const props = defineProps<{ view: ReliefView; detail?: number | 'month'; canOrder?: boolean }>();
const emit = defineEmits<{ read: [week: number] }>();
const verdict = { sent: '调粮获准', maintain: '维持', rejected: '调粮未获准' };

function read(event: MouseEvent, n: number): void {
  (event.currentTarget as HTMLButtonElement).focus();
  emit('read', n);
}
const timeline = computed(() => [1, 2, 3, 4].map(n => ({
  n,
  report: props.view.reports.find(row => row.week === n),
  now: !props.view.closed && !props.view.frozen && props.view.week === n,
})));
const rows = computed(() => props.view.reports.filter(r => props.detail === 'month' || props.detail === r.week));

function amounts(values: number[]): string {
  return values.length ? values.join('、') : '无记录';
}
</script>

<template>
  <section v-if="detail === undefined" id="chronicle" tabindex="-1" aria-label="正式周报">
    <div><h2>正式周报</h2><span>本月已录 {{ view.reports.length }} 周</span></div>
    <template v-for="{ n, report, now } in timeline" :key="n">
      <button v-if="report" class="entry" :data-week="n" aria-haspopup="dialog" @click="read($event, n)">
        <b>{{ week(n) }} · {{ verdict[report.order] }}</b>
        <span>发运 {{ amounts(report.dispatched) }}　到达 {{ amounts(report.delivered) }}</span>
        <span>需粮 {{ report.need }}　实领 {{ report.paid }}　<SupplyStatus :report="report"/></span>
      </button>
      <div v-else class="entry" :class="{ now }">
        <b>{{ week(n) }}</b><span>{{ now && canOrder ? '本周待下令' : '尚未发布' }}</span>
      </div>
    </template>
  </section>
  <template v-else>
    <h2 id="dialog-title">{{ detail === 'month' ? '月末复盘' : `${week(detail)}周报` }}</h2>
    <template v-if="detail === 'month' && stock(view, 'C') !== undefined">
      <p>C 城 · 月末仓粮 {{ stock(view, 'C') }}</p>
      <GarrisonFigures :garrison="view.garrison"/>
    </template>
    <div class="reports">
      <section v-for="r in rows" :key="r.week" class="report">
        <div class="line"><h3>{{ week(r.week) }} · {{ verdict[r.order] }}</h3><SupplyStatus :report="r"/></div>
        <p>发运 {{ amounts(r.dispatched) }}　到达 {{ amounts(r.delivered) }}</p>
        <p>需粮 {{ r.need }}　实领 {{ r.paid }}<template v-if="r.remaining !== null">　该周受理后剩余次数 {{ r.remaining }}</template></p>
      </section>
    </div>
    <p class="note">按周列出 A 城至 C 城的发运和到达，不作逐单匹配。需粮与实领是 C 城守军的供给记录。</p>
  </template>
</template>
