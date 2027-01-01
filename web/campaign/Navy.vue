<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Front } from '../campaign.ts';
import { navyStations } from '../navy.ts';
import type { CampaignUI } from './useCampaign.ts';
import { dateLabel } from './orders.ts';
import OrderList from './OrderList.vue';

const props=defineProps<{game:Front;ui:CampaignUI;city:string}>();
const stations=computed(()=>navyStations(props.game.navy,props.game.phase==='week'?props.game.choices:[]));
const blocked=computed(()=>props.game.navy?.ports.filter(p=>p.blocked).length??0);
const port=ref('');
watch(()=>props.city,id=>{port.value=stations.value.has(id)?id:'';},{immediate:true});
const visible=computed(()=>{
  const selected=stations.value.get(port.value);
  return selected?[selected]:[...stations.value.values()].filter(s=>s.blocked||s.fleets.length||s.orders.length);
});
const cityName=(id:string)=>props.game.cities.find(c=>c.id===id)?.name??id;
const date=(week:number)=>props.ui.table.value?dateLabel(props.ui.table.value.atlas,week):`第 ${week+1} 周`;
</script>
<template>
  <details v-if="game.navy" class="navy">
    <summary>舰队指挥 · {{game.navy.fleets.length}} 支 <b v-if="blocked">封锁 {{blocked}} 港</b></summary>
    <label v-if="stations.size">按港查看
      <select v-model="port">
        <option value="">全部动向与军令</option>
        <option v-for="s in stations.values()" :key="s.city" :value="s.city">
          {{cityName(s.city)}}{{s.blocked?' · 封锁':''}} · {{s.fleets.length}} 支 · {{s.orders.length}} 令
        </option>
      </select>
    </label>
    <p v-if="!visible.length">暂无舰队、封锁或可拟水军令。</p>
    <section v-for="s in visible" :key="s.city">
      <h3>{{cityName(s.city)}} <b v-if="s.blocked">港口封锁</b><small v-else-if="s.blocked===false">未封锁</small></h3>
      <div v-for="f in s.fleets" :key="f.id" class="fleet">
        <strong>{{f.name}}</strong> · {{f.status}}<template v-if="f.target"> → {{cityName(f.target)}}</template>
        <br/>战力 {{f.strength}}　载粮 {{f.food}}
      </div>
      <OrderList v-if="s.orders.length" :game="game" :ui="ui" :choices="s.orders"/>
      <p v-else-if="game.phase==='week'">本港暂无可拟水军令。</p>
    </section>
    <p v-if="game.phase!=='week'">周令阶段可按港下令。</p>
    <details v-if="game.navy.reports.length">
      <summary>水军战报 · {{game.navy.reports.length}}</summary>
      <p v-for="(r,i) in game.navy.reports" :key="i"><small>{{date(r.week)}}</small><br/>{{r.text}}</p>
    </details>
  </details>
</template>
<style scoped>
.navy {font-size:14px;font-variant-numeric:tabular-nums;border-bottom:1px solid var(--sheet-line);margin-bottom:9px;}
summary {cursor:pointer;padding:9px 0;font-size:16px;font-weight:bold;color:#205247;}
label {display:flex;align-items:center;gap:8px;}
select {flex:1;min-width:0;}
h3,p,.fleet {margin:6px 0;}
h3 {font-size:16px;}
b {color:var(--sheet-red);}
.fleet {padding:5px 8px;border-left:3px solid #205247;background:#20524710;}
p {color:#5f503b;}
</style>
