<script setup lang="ts">
import {computed} from 'vue';
import type {Front} from '../campaign.ts';
import type {CampaignUI} from './useCampaign.ts';
import OrderList from './OrderList.vue';
const props=defineProps<{game:Front;ui:CampaignUI}>();
const career=computed(()=>props.game.career);
const city=(id:string)=>props.game.cities.find(c=>c.id===id)?.name??id;
const lord=computed(()=>props.ui.table.value?.atlas.factions.find(f=>f.id===career.value?.employer)?.name);
const choices=computed(()=>{
  const rows=props.game.choices.filter(c=>c.group==='生涯');
  const chosen=rows.find(c=>props.ui.draft.value.some(p=>p.id===c.id));
  return (chosen?[chosen]:rows).map(c=>c.target?{...c,name:`${c.name} · ${city(c.target)}`}:c);
});
</script>
<template>
  <section v-if="career" class="career">
    <h3>{{ career.name }} · {{ career.role }}</h3>
    <p>{{ city(career.city) }} <span v-if="lord"> · 效力于{{ lord }}</span></p>
    <p>私金 {{ career.gold }}　声望 {{ career.fame }}　功绩 {{ career.merit }}</p>
    <p>知交：{{ career.friends.join('、') || '尚无' }}</p>
    <template v-if="!career.ruling">
      <p v-if="career.role==='在野'">结交一人并积累 2 声望，可投效驻地。迁居与任职均在月末办理。</p>
      <p v-else-if="career.role==='部将'">协训守军，功绩达 2 且声望达 4 可请任太守。辞官后可迁居。</p>
      <p v-else>自立须在地方守军辖城巡察获拥戴，功绩 3、声望 10、知交 2、私金 60。{{ career.charter?'已获拥戴。':'' }}</p>
      <small>每周选一事，消耗 1 周令。工钱由驻城支付，战乱或缺金时可能落空。先取消已选项可改令。</small>
      <OrderList v-if="choices.length" compact :game="game" :ui="ui" :choices="choices"/>
      <p v-else>请在周令时安排生涯。</p>
    </template>
    <h4>履历</h4>
    <p v-for="(entry,i) in career.log.toReversed()" :key="i">第 {{ entry.week+1 }} 周 · {{ entry.text }}</p>
    <p v-if="!career.log.length">初入乱世。未任者以地方守军治所为起点，不代表史载籍贯。</p>
  </section>
</template>
<style scoped>
.career { padding: 8px 0; font-size:14px; line-height:1.6; }
h3,h4 { margin:8px 0; }
p { margin:4px 0; }
small { display:block; margin-bottom:10px; }
</style>
