<script setup lang="ts">
import { computed } from 'vue';
import type { Front } from '../campaign.ts';
import type { CampaignUI } from './useCampaign.ts';
import OrderList from './OrderList.vue';

const props = defineProps<{game:Front; ui:CampaignUI}>();
const journal = computed(() => props.game.bonds);
const choices = (id:string) => props.game.choices.filter(c => c.group === '际遇' && c.nominee === id);
const city = (id:string) => props.game.cities.find(c => c.id === id)?.name;
</script>
<template>
  <section v-if="journal" class="bonds">
    <h3>际遇 · 名望 {{ journal.fame }}</h3>
    <p v-if="!journal.events.length">暂无待决之事。调粮送达、领军参战、授业与人事更替都可能留下新因缘。</p>
    <p v-else>每事可择其一，耗一周令；也可暂不作答。人事与城防有变，选项会随之改变。</p>
    <article v-for="e in journal.events" :key="e.eventId">
      <strong>{{ e.title }}</strong>
      <p>第 {{ e.week + 1 }} 周 · {{ e.source }}</p>
      <OrderList v-if="choices(e.eventId).length" compact :game="game" :ui="ui" :choices="choices(e.eventId)"/>
      <template v-else>
        <p v-for="o in e.options" :key="o.optionId">{{ o.label }}：{{ o.effect }}</p>
        <small>到周令时择定</small>
      </template>
    </article>
    <details v-if="journal.ties.length" open>
      <summary>往来 · 本人所记</summary>
      <p v-for="(t,i) in journal.ties" :key="i">
        <b>{{ t.name }} {{ t.score > 0 ? '+' : '' }}{{ t.score }}</b> · 第 {{ t.week + 1 }} 周
        <span v-if="t.cityId"> · {{ city(t.cityId) }}</span><br/>{{ t.source }}
      </p>
    </details>
    <details v-if="journal.decisions.length">
      <summary>旧决与后果</summary>
      <p v-for="(d,i) in journal.decisions" :key="i">
        <b>第 {{ d.week + 1 }} 周 · {{ d.title }}</b><br/>{{ d.source }}<br/>{{ d.label }}：{{ d.effect }}
      </p>
    </details>
  </section>
</template>
<style scoped>
.bonds { font-size:14px; line-height:1.55; overflow-wrap:anywhere; }
article { margin:10px 0; padding:0 0 0 10px; border-left:3px solid var(--sheet-red,#883423); }
h3,strong { color:var(--sheet-red,#883423); }
p { margin:5px 0; }
details { border-top:1px solid var(--sheet-line,#bcaa8a); margin-top:10px; }
summary { cursor:pointer; padding:8px 0; font-weight:bold; }
</style>
