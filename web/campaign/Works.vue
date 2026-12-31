<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Front } from '../campaign.ts';
import { worksPanel } from '../works.ts';
import type { CampaignUI } from './useCampaign.ts';
import OrderList from './OrderList.vue';

const props=defineProps<{game:Front;ui:CampaignUI;city:string}>();
const panel=computed(()=>worksPanel(props.game));
const study=ref(props.game.phase!=='week');
const local=ref(false);
const cityName=(id:string)=>props.game.cities.find(c=>c.id===id)?.name??id;
const nodeName=(id:string)=>props.game.works?.nodes.find(n=>n.id===id)?.name??id;
const terrain:Record<string,string>={water:'水路',pass:'关隘',land:'陆路',ford:'渡口'};
const orders=computed(()=>panel.value?.arms.filter(c=>!local.value||c.city===props.city)??[]);
</script>
<template>
  <section v-if="panel && game.works" class="works" aria-label="工艺与军备">
    <div class="switch" role="group" aria-label="工艺分册">
      <button type="button" :aria-pressed="study" @click="study=true">研习 · {{panel.completed}}/{{game.works.nodes.length}}</button>
      <button type="button" :aria-pressed="!study" @click="study=false">军备 · 已配 {{panel.issued.length}}</button>
    </div>
    <template v-if="study">
      <div v-if="panel.active" class="active">
        <b>{{panel.active.chain}} · {{panel.active.name}}</b>　研习中<br/>
        <progress :aria-label="panel.active.name" :value="panel.active.progress" :max="panel.active.cost"/>
        学力 {{panel.active.progress}}/{{panel.active.cost}} · 每周 +{{panel.active.rate}}
      </div>
      <p v-else-if="panel.completed===game.works.nodes.length">各链工艺已全部解锁。</p>
      <p v-else>月令择一项原研，不耗周令。学力逐周累积，完成前不能改研。</p>
      <OrderList v-if="panel.study.length" :choices="panel.study" :game="game" :ui="ui" compact/>
      <h3>工艺谱 <small>依次解锁 · 学力进度</small></h3>
      <div v-for="[chain,nodes] in panel.chains" :key="chain" class="chain">
        <b>{{chain}}</b>
        <span v-for="n in nodes" :key="n.id" :class="{done:n.unlocked,current:n.active}">
          {{n.name}}<small>{{n.unlocked?'已成':n.active?'在研':`${n.progress}/${n.cost}`}}</small>
        </span>
      </div>
    </template>
    <template v-else>
      <h3>造船、专兵与调舰</h3>
      <p>每部可配一舰、一种专兵。调舰须同城，接收部队须无舰。双方均须有兵、有士气且未锁定。</p>
      <label v-if="city"><input v-model="local" type="checkbox"/> 只看{{cityName(city)}}军令</label>
      <OrderList v-if="orders.length" :choices="orders" :game="game" :ui="ui"/>
      <p v-else>{{game.phase==='week'?'当前范围无可拟军备令。':'周令阶段可拟军备令。'}}</p>
      <template v-if="panel.issued.length">
        <h3>现有军备</h3>
        <div v-for="{unit,item} in panel.issued" :key="unit.id+':'+item.id" class="line">
          <span>{{cityName(unit.city)}} · {{unit.name}}</span><b>{{item.name}}</b>
        </div>
      </template>
      <h3>营造条件 <small>限本席辖城</small></h3>
      <p>须有完好设施、对应通路且未被围。造船须临水，舰船在水路和渡口接战生效。</p>
      <div v-for="g in game.works.gear" :key="g.id" class="item">
        <div class="line"><b>{{g.kind==='fleet'?'造船':'专兵'}} · {{g.name}}</b><b>{{g.gold}} 金</b></div>
        <small>{{g.unlocked?'已成':'需'}} {{nodeName(g.technology)}} · {{terrain[g.terrain]}}战力 +{{g.training}}</small>
        <small v-if="g.cities.length">{{g.cities.map(c=>cityName(c.id)+(g.unlocked&&c.reason?`（${c.reason}）`:'')).join('、')}}</small>
        <small v-else>辖内无对应场地</small>
      </div>
    </template>
  </section>
</template>
<style scoped>
.works {font-size:14px;font-variant-numeric:tabular-nums;}
.switch {display:grid;grid-template-columns:1fr 1fr;gap:5px;}
h3 {font-size:16px;margin:12px 0 4px;}
p,.active {margin:7px 0;color:#5f503b;}
.active {padding:6px 9px;background:#28493f10;border-left:3px solid #28493f;}
progress, .item small,.chain small {display:block;}
progress {width:100%;height:9px;margin:4px 0;accent-color:#28493f;}
.chain,.item,.line {padding:6px 0;border-top:1px dotted var(--sheet-line);}
.chain {display:grid;align-items:center;grid-template-columns:2.2em repeat(3,minmax(0,1fr));gap:3px;text-align:center;}
.chain b {color:var(--sheet-red);}
.chain .done,.chain .current {font-weight:bold;color:#205247;}
.chain .current {background:#28493f12;}
.line,label {display:flex;align-items:center;justify-content:space-between;gap:5px;}
label {justify-content:start;cursor:pointer;}
.item .line {padding:0;border:0;}
</style>
