<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import type { Gazette, CityIntel } from '../campaign.ts';
import { modes, ownerFor, routeNames, type Settings, type RouteKind } from './cartography.ts';
const props=defineProps<{atlas:Gazette;cities:CityIntel[];settings:Settings;zoom:number;kinds:RouteKind[];seat:string}>();
const emit=defineEmits<{locate:[id:string];zoom:[factor:number];reset:[];change:[next:Settings]}>();
const panel=ref<''|'layer'|'search'|'routes'>('');
const root=ref<HTMLElement>(),search=ref<HTMLInputElement>(),query=ref('');
const options=[['layer','图层','M2 8 12 3 22 8 12 13Z M2 12 12 17 22 12 M2 16 12 21 22 16'],['routes','道路','M3 18Q9 18 9 12T17 6 M6 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M23 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0'],['search','寻城','M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15 22 22']] as const;
function change(patch:Partial<Settings>){emit('change',{...props.settings,...patch});}
function toggle(kind:RouteKind){
  const roads=props.settings.roads;
  change({roads:roads.includes(kind)?roads.filter(r=>r!==kind):[...roads,kind]});
}
function show(mode:typeof panel.value){
  panel.value=panel.value===mode?'':mode;
  if(panel.value==='search')void nextTick(()=>search.value?.focus());
}
const counts=computed(()=>{
  const ids=props.cities.map(c=>ownerFor(c,props.settings.layer));
  return props.atlas.factions.map(f=>({...f,count:ids.filter(id=>id===f.id).length}));
});
const results=computed(()=>props.cities.filter(c=> (c.name+c.region).includes(query.value.trim())));
function jump(city?:CityIntel){if(!city)return; panel.value='';query.value='';emit('locate',city.id);}
function close(e:Event){
  // The floating dossier is a sibling surface, not a click on the map.
  if(e.target instanceof Element && e.target.closest('#war-scroll,.seal-tab'))return;
  if(!root.value?.contains(e.target as Node))panel.value='';
}
onMounted(()=>document.addEventListener('pointerdown',close));
onUnmounted(()=>document.removeEventListener('pointerdown',close));
</script>
<template>
  <div ref="root" class="chart-tools" @keydown.esc.stop="panel=''">
    <section v-if="panel" class="picker">
      <header><strong>{{ panel==='layer'?'阅图与势力':panel==='search'?'定位城池':'道路与地貌' }}</strong><button aria-label="关闭筛选" @click="panel=''">×</button></header>
      <template v-if="panel==='layer'">
        <div class="modes"><button v-for="(name,k) in modes" :key="k" :aria-pressed="settings.layer===k" @click="change({layer:k, faction:''})">{{ name }}</button></div>
        <label v-if="settings.layer!=='grain'"><input type="checkbox" :checked="settings.paint" @change="change({paint:!settings.paint})"/> 城域着色 <small>示意范围，非疆界</small></label>
        <p v-else>粮：有库存　空：空仓　欠：欠付</p>
        <small>点势力聚焦 · {{ settings.layer==='military'?'只标明已知军控':'按公开归属' }}</small>
        <div class="factions">
          <button :aria-pressed="!settings.faction" @click="change({faction:''})">全部势力</button>
          <button v-for="f in counts" :key="f.id" :aria-pressed="settings.faction===f.id" @click="change({faction:settings.faction===f.id?'':f.id})"><i><svg viewBox="0 0 12 12"><rect width="12" height="12" rx="2" :fill="f.color"/></svg></i>{{ f.name }}{{ f.id===seat?' · 我':'' }} <b>{{ settings.layer==='military'&&!f.count?'—':f.count }}</b></button>
        </div>
      </template>
      <template v-if="panel==='routes'">
        <label v-for="k in kinds" :key="k"><input type="checkbox" :checked="settings.roads.includes(k)" @change="toggle(k)"/><span class="sample" :class="k"/>{{ routeNames[k] }}</label>
        <label><input type="checkbox" :checked="settings.relief" @change="change({relief:!settings.relief})"/> 山川地貌</label>
        <small>类型为剧本示意，通行与耗时看调运命令。</small>
        <button class="wide" @click="change({roads:[...kinds],relief:true})">恢复全部道路和地貌</button>
      </template>
      <template v-if="panel==='search'">
        <input ref="search" v-model="query" type="search" placeholder="城名 / 地区" aria-label="搜索城池或区域" @keydown.enter.prevent="!$event.isComposing && jump(results[0])"/>
        <p v-if="!results.length">未找到城池</p>
        <div class="matches" aria-label="定位城池"><button v-for="c in results" :key="c.id" @click="jump(c)">{{ c.name }}<small>{{ c.region }}</small></button></div>
      </template>
    </section>
    <div class="dock" aria-label="沙盘工具">
      <button v-for="[id,title,path] in options" :key="id" :aria-label="title" :title="title" :aria-expanded="panel===id" @click="show(id)"><svg viewBox="-1 0 26 24" aria-hidden="true"><path :d="path"/></svg><span>{{ id==='layer'?modes[settings.layer]:title }}</span></button>
      <em/>
      <button aria-label="缩小" @click="emit('zoom',1/1.35)">−</button>
      <button class="reset" aria-label="重置视野" title="全图" @click="emit('reset')">{{Math.round(zoom*100)}}%</button>
      <button aria-label="放大" @click="emit('zoom',1.35)">＋</button>
    </div>
  </div>
</template>
<style scoped>
.chart-tools {position:absolute;bottom:14px;left:16px;color:#f9edcf;z-index:4;font-size:15px;}
.dock,.picker {border:1px solid #d6b36c;outline:2px solid #213831;background:#172f2df7;box-shadow:0 6px 18px #241b1466;border-radius:7px;}
.dock,.picker header,.picker label,.factions button,.matches button,.modes {display:flex;align-items:center;}
.dock {padding:3px;gap:2px;}
.chart-tools button {border:1px solid transparent;min-width:40px;min-height:40px;padding:5px 8px;border-radius:5px;}
.dock button {display:grid;justify-items:center;align-content:center;line-height:1.24;gap:2px;font-size:22px;}
.dock button span {font:13px/1.2 sans-serif;}
.dock .reset {font:bold 14px sans-serif;padding:3px;min-width:48px;}
.dock button[aria-expanded=true] {background:#e8cca0;color:#1f3533;}
.dock em {border-right:1px solid #b69b67;height:27px;margin:0 3px;}
.dock svg {width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linejoin:round;stroke-linecap:round;}
.picker {position:absolute;bottom:calc(100% + 9px);left:0;width:min(334px,calc(100vw - 32px));max-height:calc(100dvh - 188px);overflow:auto;padding:8px 14px 14px;overscroll-behavior:contain;}
.picker header {position:sticky;z-index:1;top:-8px;background:#172f2d;justify-content:space-between;font:bold 19px var(--brush);}
.modes {gap:4px;}
.modes button,.wide {border-color:#726245;flex:1;margin-block:5px;}
.wide {width:100%;}
.picker button[aria-pressed=true] {color:#f8d898;border-color:#d8b56e;background:#35574c;}
.picker label {gap:10px;min-height:40px;cursor:pointer;}
.picker input[type=checkbox] {width:18px;height:18px;min-height:0;accent-color:#d6ac64;margin:0;}
.picker input[type=search] {width:100%;margin:4px 0;}
.factions,.matches {display:grid;grid-template-columns:1fr 1fr;gap:3px;margin-top:6px;}
.factions button,.matches button {gap:7px;font-size:14px;line-height:1.3;}
.factions b,.matches small {margin-left:auto;}
i svg {width:13px;}
.sample {width:60px;border-top:3px solid #debd8c;}
.sample.water {border-top:5px double #68c9f3;}
.sample.pass {border-top:3px dashed #e79563;}
.sample.ford {border-top:3px dotted #83e0d4;}
@media(max-width:839px){.chart-tools{left:10px;bottom:10px}.dock button{padding:4px;min-width:36px}.dock{gap:0}.picker{max-height:min(45dvh,330px)}}
</style>
