<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Gazette, Front } from '../campaign.ts';
import { supply } from './orders.ts';
import { navyStations } from '../navy.ts';
import { districts, ownerFor, roadKey, routeNames, traces, type Settings } from './cartography.ts';
import { useChart } from './useChart.ts';
import ChartTools from './ChartTools.vue';
import ReliefInk from './ReliefInk.vue';
import RouteInk from './RouteInk.vue';
const props = defineProps<{ atlas:Gazette; game:Front; selected:string; targets:string[]; target:string; seat:string;routeKeys:readonly string[];routeLabel:string }>();
const emit = defineEmits<{ select:[id:string]; cancel:[] }>();
// A Board is keyed by room and seat. Geography stays fixed while ownership and
// visibility are refreshed with every committed front.
const cells=districts(props.atlas.cities), routes=traces(props.atlas);
const kinds=Object.keys(routeNames).filter(k=>routes.some(r=>r.kind===k)) as Settings['roads'];
const settings=ref<Settings>({layer:'owner',faction:'',paint:true,relief:true,roads:[...kinds]});
const svg=ref<SVGSVGElement>();
const index=computed(()=>new Map(props.game.cities.map(c=>[c.id,c])));
const selected=computed(()=>index.value.get(props.target||props.selected));
const {transform,scale,view,zoomBy,locate,reset,down,move,up,cancel,wheel,pan}=useChart(svg,()=>selected.value,id=>emit('select',id));
function jump(id:string){const p=index.value.get(id);if(p){locate(p);emit('select',id);}}
const factions=new Map(props.atlas.factions.map(f=>[f.id,f]));
const displayed=computed<typeof routes>(previous=>{
  const shown=routes.filter(r=>settings.value.roads.includes(r.kind)&&index.value.has(r.from.id)&&index.value.has(r.to.id));
  return previous?.length===shown.length && shown.every((r,i)=>r===previous[i]) ? previous : shown;
});
const edge=computed(()=>displayed.value.find(r=>r.key===roadKey(props.selected,props.target)));
const regions=computed(()=>cells.flatMap(cell=>{
  const c=index.value.get(cell.id);if(!c)return [];
  const key=ownerFor(c,settings.value.layer), f=factions.get(key);
  const dim=settings.value.faction&&settings.value.faction!==key;
  const fill=f?.playable===false?'#938e74':f?.color;
  const base=f?.playable===false ? .095 : settings.value.faction ? .58 : .38;
  const opacity=dim ? .035 : !f ? .49 : base;
  return [{...cell,fill:fill??'url(#fog)',opacity}];
}));
const stations=computed(()=>navyStations(props.game.navy));
const markers=computed(()=>{
  const mode=settings.value.layer;
  const all=props.game.cities.map(c=>{
    const key=ownerFor(c,mode),f=factions.get(key);
    const info=mode==='grain'?supply(c.details):{color:f?.color??'#666961',mark:f?.name.slice(0,1)??'?',title:f?.name??'军控未明'};
    const active=c.id===props.selected||c.id===props.target,available=props.targets.includes(c.id);
    const capital=f?.playable!==false&&f?.capital===c.id, mine=key===props.seat;
    const dim=!!settings.value.faction&&key!==settings.value.faction&&!active&&!available;
    const priority=active?6:available?5:dim?0:capital?4:mine?3:2;
    const station=stations.value.get(c.id);
    const fleets=station?.fleets.map(f=>f.name).join('、')||undefined;
    return {c,active,capital,available,mine,dim,priority,...info,fleets,blocked:station?.blocked===true};
  });
  const occupied:{x:number;y:number;w:number}[]=[];
  const factor=Math.max(.62/scale.value,1/Math.sqrt(view.value.zoom));
  return all.sort((a,b)=>b.priority-a.priority).map(m=>{
    const {x,y,name}=m.c,w=(name.length*21+12)*factor;
    const show=m.active||!occupied.some(p=>Math.abs(p.y-y)<55*factor&&Math.abs(p.x-x)<(p.w+w)/2);
    if(show)occupied.push({x,y,w});
    return {...m,show,k:show||m.available?factor:factor*.54};
  }).reverse();
});
const targetLabel=computed(()=>props.target?`${index.value.get(props.selected)?.name} → ${selected.value?.name}`:'');
</script>
<template>
  <div class="scroll-map">
    <svg class="world-canvas" ref="svg" tabindex="0" role="group" aria-label="天下图，拖动平移，滚轮或双指缩放，使用沙盘工具筛选和定位" @wheel="wheel" @keydown="pan" @keydown.esc.stop="emit('cancel')" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel" @lostpointercapture="cancel">
      <defs>
        <pattern id="fibers" width="69" height="47" patternUnits="userSpaceOnUse"><path d="M1 3h32m-6 6h17M9 19h24m8 4h19M7 28h20m6 9h34M3 43h28" stroke="#998353" stroke-width=".5" opacity=".25"/></pattern>
        <pattern id="fog" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M0 10 10 0" stroke="#7b7b6a" stroke-width="1" opacity=".6"/></pattern>
        <linearGradient id="wash" x1="0" y1="0" x2="0" y2="1"><stop stop-color="white" stop-opacity="0"/><stop offset=".085" stop-color="white"/><stop offset=".92" stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient>
        <mask id="district-fade" maskUnits="userSpaceOnUse" x="-55" y="-40" width="1310" height="900"><rect x="-55" y="-40" width="1310" height="900" fill="url(#wash)"/></mask>
        <radialGradient id="rice"><stop stop-color="#fff4d9"/><stop offset="1" stop-color="#dfd1aa"/></radialGradient>
        <g id="route-pass"><path d="M-8 4 -3 -5 0 -1 3 -6 9 4Z" fill="#984521" stroke="#fff0c8" stroke-width="1.8"/></g>
        <g id="route-ford" stroke="#154c51" fill="#fcf0c4" stroke-width="1.8"><path d="M-8 4Q0-11 8 4H4Q0-4-4 4Z"/><path d="M-6 6H6"/></g>
        <g id="route-water" fill="#16556f" stroke="#fdf0ce" stroke-width="1"><path d="M-10 1H10L6 6H-5Z M-5 0 1-8V0Z"/></g>
      </defs>
      <g data-world :transform="transform">
        <g data-terrain>
          <rect x="-3000" y="-2400" width="7200" height="5800" fill="#e5d7b6"/>
          <rect x="-240" y="-180" width="1680" height="1160" fill="url(#rice)"/>
          <rect x="-3000" y="-2400" width="7200" height="5800" fill="url(#fibers)"/>
          <g v-if="settings.paint && settings.layer!=='grain'" class="regions" mask="url(#district-fade)" :data-mode="settings.layer">
            <polygon v-for="cell in regions" :key="cell.id" :data-cell="cell.id" :points="cell.path" :fill="cell.fill" :fill-opacity="cell.opacity" stroke="#635737" stroke-opacity=".18" stroke-width="1.3"/>
          </g>
          <ReliefInk v-if="settings.relief"/>
        </g>
        <RouteInk :routes="displayed" :selected-key="edge?.key" :highlighted-keys="routeKeys" :scale="scale"/>
        <g v-for="m in markers" :key="m.c.id" :data-place="m.c.id" :transform="`translate(${m.c.x} ${m.c.y}) scale(${m.k})`" class="place" :opacity="m.dim ? .32 : 1">
          <title>{{ m.c.name }} · {{ m.title }}{{m.mine?' · 本方':''}}{{m.fleets?' · 我方舰队：'+m.fleets:''}}{{m.blocked?' · 港口封锁':''}}</title>
          <circle r="26" fill="transparent"/>
          <circle v-if="m.active||m.available" r="23" fill="#fff2cb" stroke-width="4" :stroke="m.active?'#9b301d':'#19594e'" :stroke-dasharray="m.active?'':'6 3'"/>
          <path v-if="m.capital" d="M-19-12 0-23 19-12Z" fill="#563d22" stroke="#fff0bf" stroke-width="1.6"/>
          <path d="M-16 12V-13h7v5h6v-6h6v6h6v-5h7v25Z" :fill="m.color" stroke="#392917" stroke-width="2.5"/>
          <text y="8" fill="#fff6da" stroke="#322912" stroke-width="2.5" font-size="17">{{ m.mark }}</text>
          <text v-if="m.show" y="36" font-size="21" stroke="#fff2d5" stroke-width="6" :fill="m.active?'#942614':'#161e19'">{{ m.c.name }}</text>
          <g v-if="m.fleets" data-fleet transform="translate(-21 -15)">
            <circle r="12" fill="#16556f" stroke="#fff2d5" stroke-width="2"/>
            <text y="6" font-size="16" fill="#fff6da">舰</text>
          </g>
          <g v-if="m.blocked" data-blockade transform="translate(21 -15)">
            <rect x="-12" y="-12" width="24" height="24" rx="3" fill="#942614" stroke="#fff2d5" stroke-width="2"/>
            <text y="6" font-size="16" fill="#fff6da">封</text>
          </g>
        </g>
      </g>
    </svg>
    <div class="map-key" aria-live="polite">
      <strong v-if="routeLabel">{{routeLabel}}<span v-if="routeKeys.some(k=>!displayed.some(r=>r.key===k))"> · 部分路段已筛除</span></strong>
      <strong v-else-if="targetLabel">{{targetLabel}}</strong>
      <span v-else-if="targets.length">虚圈 · 可选目标</span>
      <span v-else-if="settings.layer==='grain'">欠：欠付 · 空：空仓 · ？未明</span>
      <span v-else-if="settings.faction">聚焦 · {{ factions.get(settings.faction)?.name }}</span>
      <span v-else-if="settings.layer==='military'">斜纹：军控未明</span>
      <span v-else>城域示意 · 非实测边界</span>
      <span class="keys" v-if="settings.roads.length"><i v-for="k in settings.roads" :key="k" :class="k">{{ routeNames[k] }}</i></span>
    </div>
    <ChartTools :atlas="atlas" :cities="game.cities" :seat="seat" :settings="settings" :zoom="view.zoom" :kinds="kinds" @change="settings=$event" @locate="jump" @zoom="zoomBy" @reset="reset"/>
  </div>
</template>
<style scoped>
.scroll-map {position:absolute;inset:0;overflow:hidden;isolation:isolate;container-type:size;background:#e6d8b5;color:#273731;}
.world-canvas {width:100%;height:100%;touch-action:none;user-select:none;cursor:grab;}
.world-canvas:active {cursor:grabbing;}
.place{cursor:pointer;}
.place:hover path {stroke:#9c301a;stroke-width:4;}
text {font-family:var(--brush);font-weight:900;paint-order:stroke;}
.place text {text-anchor:middle;}
.map-key {position:absolute;left:16px;top:13px;display:flex;gap:10px;align-items:center;pointer-events:none;padding:5px 10px;border:1px solid #927c50a6;background:#fff1cde8;font:14px/1.45 'Microsoft YaHei',sans-serif;box-shadow:0 2px 8px #5e45201c;border-radius:4px;}
.map-key strong {color:#862f21;}
.keys,.keys i {display:flex;align-items:center;gap:5px;font-style:normal;}
.keys i:before {content:'';display:block;width:18px;border-top:2px solid #926738;}
.keys .water:before {border-top:5px double #1c7098;}
.keys .pass:before {border-top:3px dashed #924620;}
.keys .ford:before {border-top:3px dotted #215d60;}
.map-key{max-width:calc(100% - 42px);flex-wrap:wrap;}
@media(max-width:839px){
  .keys{display:none}
  .map-key{left:10px;top:8px;font-size:13px;white-space:nowrap;overflow:hidden}
  .map-key strong{overflow:hidden;text-overflow:ellipsis}
  .scroll-map :deep(.chart-tools){bottom:auto;top:48px}
  .scroll-map :deep(.picker){bottom:auto;top:calc(100% + 8px);max-height:max(72px,calc(47cqh - 110px))}
}
</style>
