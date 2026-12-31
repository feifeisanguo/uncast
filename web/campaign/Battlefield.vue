<script setup lang="ts">
import { computed } from 'vue';
import type { Front } from '../campaign.ts';
import type { CampaignUI } from './useCampaign.ts';
const props=defineProps<{game:Front;ui:CampaignUI;selected:string}>();
const emit=defineEmits<{select:[id:string]}>();
const city=(id?:string)=>props.game.cities.find(c=>c.id===id)?.name??'方位未明';
const lines=computed(()=>(props.game.battles??[]).flatMap(b=>{
  const u=props.game.units.find(x=>x.id===b.unit);
  const choice=props.game.choices.find(c=>c.unit===b.unit&&props.ui.draft.value.some(p=>p.id===c.id));
  return u?[{u,b,choice}]:[];
}));
const remaining=computed(()=>lines.value.filter(x=>!x.choice&&x.b.attack).slice(0,Math.max(0,props.game.limit-props.ui.draft.value.length)));
function attack(){for(const {b} of remaining.value)props.ui.add(b.attack!);}
const latest=computed(()=>props.game.reports.filter(r=>r.category==='战报').slice(0,4));
</script>
<template>
  <section class="field" aria-label="战场指挥">
    <header><div><small>本方行动 · {{ lines.length }} 部</small><h2>临阵调度</h2></div>
      <button class="primary" :disabled="!ui.editable.value || !remaining.length" @click="attack">拟令 · {{ remaining.length }} 部进攻</button>
    </header>
    <p>临阵手令优先，每部每轮 1 点。未下手令时沿用有效方针，不另扣点；无有效方针则维持，不主动出击。</p>
    <p>兵情与方针取自上次公布，未标方针即默认维持。本周调整通过复核后，本轮就适用。</p>
    <button v-for="{u,b,choice} in lines" :key="u.id" class="front" :aria-pressed="selected===u.id" @click="emit('select',u.id)">
      <span class="camp"><small>{{ city(u.city) }} · {{ u.type }}</small><b>{{ u.name }}</b><span>{{ u.troops }} 兵</span></span>
      <svg viewBox="0 0 110 100" aria-hidden="true"><path d="M12 10 87 80M98 10 23 80" stroke="#f8e8b8" stroke-width="5"/><path d="M12 9 4 34 30 35 23 18ZM98 9 106 34 80 35 87 18Z" fill="#b85336"/><path d="M7 72 30 91M80 91 103 72" stroke="#e9b268" stroke-width="6"/></svg>
      <span class="camp opponent"><small>{{ city(b.target) }} · 敌方</small><b>{{ b.opponent }}</b><span>{{ b.strengthBand ? `≤ ${b.strengthBand} 兵` : '兵力未明' }}</span></span>
      <span class="status">士气 {{ u.morale }}　指挥 {{ b.command }}　伤 {{ u.wounded }} <strong>{{ choice ? `拟手令：${choice.name}` : '未拟手令' }}</strong></span>
      <span class="previous">上次公布：{{ u.status }}</span>
    </button>
    <h3 v-if="latest.length">前线来报</h3>
    <p v-for="(r,i) in latest" :key="i">{{ r.text }}</p>
  </section>
</template>
<style scoped>
.field {min-width:0; overflow:auto; padding:clamp(10px,2vw,28px); border:1px solid var(--line); background:linear-gradient(125deg,#142e2ae8,#212423bc),url('/landscape.svg') center/cover;}
header,.status {display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;}
h2 {font: bold clamp(24px,3vw,36px) var(--brush); letter-spacing:.14em;}
h3 {margin:18px 0 6px;}
p {margin:8px 0 14px; line-height:1.5;}
button.front {display:grid; grid-template-columns:1fr minmax(38px,15%) 1fr; align-items:center; gap:12px 5px; width:100%; margin:10px 0; background:linear-gradient(105deg,#1e4945f5,#142a28ee 48%,#532b26eb); padding:clamp(10px,2vw,24px); text-align:left;}
.front[aria-pressed=true] {outline:2px solid #dbaf66;}
.camp {display:grid; gap:7px; border-left:4px solid #9fcfc0; padding-left:10px;}
.opponent {border:0; border-right:4px solid #db896c; padding:0 10px 0 0; text-align:right;}
.camp b {font: bold clamp(21px,2.2vw,32px) var(--brush); color:#ffe4a6;}
.status,.previous {grid-column:1/-1; font-size:14px;}
.status {padding-top:10px; border-top:1px solid #d3b37a55;}
@media(max-width:960px){.field{max-height:56dvh;}}
</style>
