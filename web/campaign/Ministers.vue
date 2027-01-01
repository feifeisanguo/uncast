<script setup lang="ts">
import { computed } from 'vue';
import type { Front } from '../campaign.ts';
import { availableOffice, officeNames } from '../ministers.ts';
import type { CampaignUI } from './useCampaign.ts';
import OrderList from './OrderList.vue';
const props=defineProps<{game:Front;ui:CampaignUI}>();
const choices=computed(()=>props.game.choices.filter(c=>c.group==='重臣'&&availableOffice(c,props.game.choices,props.ui.draft.value)));
</script>
<template>
  <details v-if="game.ministers">
    <summary>重臣 · {{ game.ministers.slots.filter(s=>s.current).length }}/2</summary>
    <p>都城：{{ game.cities.find(c=>c.id===game.ministers?.cityId)?.name }}。内政按月结算，同名特性只计一次，战斗适性最高 S。</p>
    <section v-for="s in game.ministers.slots" :key="s.office">
      <strong>{{ officeNames[s.office] }} · {{ s.current?.name ?? '空缺' }}</strong>
      <p v-if="s.current">{{ s.current.trait }}：{{ s.current.effect }}</p>
      <OrderList v-if="choices.some(c=>c.office===s.office)" compact :game="game" :ui="ui" :choices="choices.filter(c=>c.office===s.office)"/>
      <p v-else>候选：{{ s.candidates.map(c=>c.name).join('、') || '暂无' }}</p>
    </section>
    <small>周令时任免，每职选一道。改选请先取消已选项。</small>
  </details>
</template>
<style scoped>
details { margin-top:8px; border-top:1px solid var(--sheet-line); font-size:14px; }
summary { cursor:pointer; padding:10px 0; font-weight:bold; }
section { margin:10px 0; }
p { line-height:1.5; margin:4px 0; }
</style>
