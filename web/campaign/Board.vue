<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { Front, Table } from '../campaign.ts';
import type { CampaignUI } from './useCampaign.ts';
import { useSelection } from './selection.ts';
import { previewRoute } from './itinerary.ts';
import { dateLabel, reportsFor, stages, canEdit } from './orders.ts';
import MapScroll from './MapScroll.vue';
import Battlefield from './Battlefield.vue';
import CitySheet from './CitySheet.vue';
import OrderList from './OrderList.vue';
import Queue from './Queue.vue';
import Works from './Works.vue';
import Mentorship from './Mentorship.vue';
import Ministers from './Ministers.vue';
import Career from './Career.vue';
import Household from './Household.vue';
import Bonds from './Bonds.vue';
import Navy from './Navy.vue';
import { availableOffice } from '../ministers.ts';
const props = defineProps<{ table:Table; game:Front; seatName:string; ui:CampaignUI }>();
const emit = defineEmits<{ lobby:[] }>();
const { city, unit, target, tab, group, choices, targets, visible, selectCity, selectUnit, all } = useSelection(() => props.game,props.table.seat,props.table.atlas.factions.find(f=>f.id===props.table.seat)?.capital);
const tabs = computed(()=>{
  const result:(typeof tab.value)[]=['城池','军令'];
  if(props.game.works||props.game.navy)result.push('工艺');
  if(props.game.career||props.game.household||props.game.bonds)result.push('人生');
  result.push('战报');return result;
});
const open=ref(true),handle=ref<HTMLButtonElement>(),book=ref<HTMLElement>();
const cityOnly=ref(false),query=ref(''),reportType=ref(''),find=ref('');
const scroll=ref<HTMLDivElement>();
const battle=computed(()=>props.game.phase==='battle' && !!props.game.battles?.length);
const cityName=(id?:string)=>props.game.cities.find(c=>c.id===id)?.name??'';
const inScope=(c:Front['choices'][number])=>!cityOnly.value||c.city===city.value?.id;
const groups=computed(()=>[...new Set(choices.value.filter(inScope).map(c=>c.group))]);
const orders=computed(()=>visible.value.filter(c=>availableOffice(c,props.game.choices,props.ui.draft.value)&&inScope(c)&&(!find.value.trim()||
  [cityName(c.city),cityName(c.target),props.game.units.find(u=>u.id===c.unit)?.name,c.name,c.group].some(s=>s?.includes(find.value.trim())))));
const categories=computed(()=>[...new Set(props.game.reports.map(r=>r.category))]);
const reports=computed(()=>reportsFor(props.game,reportType.value,query.value));
const title=computed(()=>tab.value==='战报'?'军情邸报':tab.value==='城池'?city.value?.name:target.value?`${city.value?.name} → ${cityName(target.value)}`:unit.value?.name??(cityOnly.value?city.value?.name:stages[props.game.phase]));
const targetsHere=computed(()=>[...new Set(targets.value)]);
const previewId=ref('');
const itinerary=computed(()=>previewRoute(props.game.choices.find(c=>c.id===previewId.value),props.game,props.table.atlas));
function preview(id:string){previewId.value=previewId.value===id?'':id;}
watch([tab,group,target,find,()=>city.value?.id,()=>unit.value?.id,()=>props.game.window,()=>props.game.locked],()=>{previewId.value='';});
function clear(){previewId.value='';all();cityOnly.value=false;find.value='';}
function select(id:string){
  open.value=true;cityOnly.value=false;find.value='';selectCity(id);
}
function troop(id:string){
  clear();open.value=true;if(!id)return;selectUnit(id);
  if(targets.value.length)group.value='出征';
}
function localOrders(){clear();cityOnly.value=true;tab.value='军令';}
function toggle(){
  open.value=!open.value;
  void nextTick(()=>{if(open.value)book.value?.focus({preventScroll:true});else handle.value?.focus({preventScroll:true});});
}
function escape(e:KeyboardEvent){
  if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||document.querySelector('dialog[open]')||
    (e.target instanceof Element&&e.target.closest('input,textarea,select,.chart-tools')))return;
  if(target.value){target.value='';return;}
  if(unit.value||cityOnly.value){clear();tab.value='城池';return;}
  if(open.value)toggle();
}
onMounted(()=>window.addEventListener('keydown',escape));
onUnmounted(()=>window.removeEventListener('keydown',escape));
watch([tab,()=>city.value?.id,()=>unit.value?.id,target,group,()=>props.game.window],()=>scroll.value?.scrollTo(0,0));
watch(()=>props.game.window,()=>{
  find.value='';cityOnly.value=false;
  if(['choice','battle','end','paused'].includes(props.game.phase))open.value=true;
  if(props.game.phase==='week'||props.game.phase==='month'){
    if(props.game.career&&!props.game.career.ruling)tab.value='人生';
    else if(!tabs.value.includes(tab.value)||!['工艺','人生'].includes(tab.value))tab.value='城池';
  }
});
watch(categories,values=>{if(!values.includes(reportType.value))reportType.value='';});
</script>
<template>
  <div class="war-room">
    <MapScroll v-show="!battle" :atlas="table.atlas" :game="game" :selected="city?.id ?? ''" :seat="table.seat" :target="target" :targets="targets" :route-keys="itinerary?.keys ?? []" :route-label="itinerary?.label ?? ''" @select="select" @cancel="clear"/>
    <Battlefield v-if="battle" :game="game" :ui="ui" :selected="unit?.id ?? ''" @select="troop"/>
    <button v-if="!open" ref="handle" class="seal-tab" aria-controls="war-scroll" aria-expanded="false" aria-label="展开卷轴" @click="toggle">
      <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 5H6Q1 5 4 9H7M7 6V18Q7 21 10 21H19L22 17H10M18 5V17M10 9H15M10 12H15"/></svg>
      <span>{{tab}}</span><b v-if="ui.draft.value.length">{{ui.draft.value.length}}</b><span v-else>‹</span>
    </button>
    <transition name="unfold">
      <aside v-show="open" id="war-scroll" class="dossier" aria-label="战局卷轴" ref="book" tabindex="-1">
        <div class="roller" aria-hidden="true"/>
        <nav aria-label="战局面板">
          <button v-for="t in tabs" :key="t" :aria-pressed="tab===t" @click="tab=t">{{t}}<i v-if="t==='军令' && ui.draft.value.length">{{ui.draft.value.length}}</i><i v-if="t==='人生' && game.bonds?.events.length" aria-label="有待决际遇">◆</i></button>
          <button class="fold" aria-expanded="true" aria-label="收起卷轴" title="收起卷轴 · Esc" @click="toggle"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 5 13 12 6 19M13 5 20 12 13 19"/></svg></button>
        </nav>
        <div ref="scroll" class="folio" tabindex="0">
          <div v-if="game.outcome" class="outcome">{{ game.outcome }} <button @click="emit('lobby')">再开一局</button></div>
          <section v-if="tab==='城池'">
            <CitySheet v-if="city" :city="city" :atlas="table.atlas" :game="game" :ui="ui" :preview-id="previewId" @preview="preview" @unit="troop" @orders="localOrders"/>
            <p v-else>无可见城池</p>
            <Ministers v-if="game.ministers" :game="game" :ui="ui"/>
            <Mentorship v-if="city && game.mentorship" :game="game" :ui="ui" :city="city.id"/>
          </section>
          <section v-else-if="tab==='人生'">
            <Career v-if="game.career" :game="game" :ui="ui"/>
            <Bonds v-if="game.bonds" :game="game" :ui="ui"/>
            <Household v-if="game.household" :game="game" :ui="ui"/>
          </section>
          <section v-else-if="tab==='工艺'">
            <Navy v-if="game.navy" :game="game" :ui="ui" :city="city?.id ?? ''"/>
            <Works v-if="game.works" :game="game" :ui="ui" :city="city?.id ?? ''"/>
          </section>
          <section v-else-if="tab==='军令'">
            <p v-if="!canEdit(game)">{{game.prompt}}</p>
            <template v-else>
              <div class="subtitle"><h3>{{title}}</h3><button v-if="cityOnly||unit||group||find" @click="clear">全部命令</button></div>
              <p v-if="game.phase==='battle'" class="hint">每部可下一道手令。未选时沿用有效方针，否则维持。</p>
              <p v-if="game.phase==='choice'" class="hint">选一项命途，确认前可以改选。</p>
              <template v-else>
                <div v-if="!unit&&!cityOnly&&game.phase!=='battle'" class="filters">
                  <input v-model="find" type="search" aria-label="筛选命令" placeholder="按城池、将领或命令查找"/>
                </div>
                <div v-if="unit" class="hint">{{cityName(unit.city)}} · {{ unit.troops }} 兵 · {{unit.status}}</div>
                <div v-if="targetsHere.length" class="targets">
                  <small>出征目标</small><button v-for="id in targetsHere" :key="id" :aria-pressed="id===target" @click="target===id ? target='' : select(id)">{{cityName(id)}}</button>
                </div>
                <div v-if="groups.length>1" class="filters tags"><button v-for="g in groups" :key="g" :aria-pressed="g===group" @click="target='';group=group===g?'':g">{{g}}</button></div>
              </template>
              <OrderList :key="game.window" :ui="ui" :game="game" :choices="orders" :preview-id="previewId" @preview="preview"/>
            </template>
          </section>
          <section v-else>
            <h3>军情邸报</h3>
            <div class="filters"><select v-model="reportType" aria-label="战报类别"><option value="">全部战报</option><option v-for="c in categories" :key="c">{{c}}</option></select><input v-model="query" type="search" aria-label="筛选战报" placeholder="查找战报"/></div>
            <p v-if="!reports.length">暂无匹配战报。</p>
            <article v-for="(r,i) in reports" :key="i"><small>{{dateLabel(table.atlas,r.week)}} · {{r.category}}</small><p>{{r.text}}</p></article>
          </section>
        </div>
        <Queue :ui="ui" :game="game" :seat-name="seatName"/>
        <div class="roller" aria-hidden="true"/>
      </aside>
    </transition>
  </div>
</template>
<style scoped>
.war-room {position:relative;flex:1;min-height:0;overflow:hidden;--sheet-width:clamp(348px,28vw,400px);--sheet-ink:#2b2921;--sheet-red:#922f1d;--sheet-line:#b29a70;}
.war-room :deep(.field){position:absolute;inset:0;padding-right:calc(var(--sheet-width) + 56px);max-height:none;}
/* The scroll floats above both scenes. Neither scene reads its open state. */
.war-room {isolation:isolate;}
.dossier {overscroll-behavior:contain;}
.dossier {display:grid;grid-template-columns:minmax(0,1fr);padding:0;border:0;grid-template-rows:12px auto minmax(0,1fr) auto 12px;position:absolute;right:16px;top:14px;bottom:14px;z-index:3;width:var(--sheet-width);background:linear-gradient(90deg,#d6bc8c,#f2e5c8 4%,#f8efda 52%,#f0dfbd 96%,#c0a06d);color:var(--sheet-ink);box-shadow:0 9px 30px #382c1d4d,inset 0 0 0 1px #7c603d;outline:1px solid #b59964;outline-offset:-6px;overflow-wrap:anywhere;font-size:15px;line-height:1.45;}
.roller {height:13px;margin:0 -8px;border:1px solid #54351e;border-radius:4px;background:linear-gradient(90deg,#6b4927 0 2%,#caa356 2% 4%,transparent 4% 96%,#caa356 96% 98%,#6b4927 98%),linear-gradient(#5e4025,#c49c59 27%,#987043 51%,#412819);box-shadow:0 2px 4px #39251440;}
nav {display:flex;gap:3px;margin:8px 12px 0;border-bottom:1px solid var(--sheet-line);padding-bottom:7px;}
.dossier nav button {flex:1;font:bold 18px var(--brush);border-color:transparent;color:#473e2e;}
.dossier nav button:not(.fold) {padding-inline:3px;white-space:nowrap;}
.dossier nav button.fold {flex:0 0 40px;min-width:40px;display:grid;place-items:center;}
.fold svg {width:21px;}
.dossier i {font:12px sans-serif;padding-left:3px;}
.folio {overflow-y:auto;overscroll-behavior:contain;margin-inline:9px;padding:12px;scrollbar-color:#ac946a transparent;scrollbar-width:thin;}
.dossier :deep(:is(button,input,select)){min-height:38px;border:1px solid var(--sheet-line);padding:6px 9px;border-radius:4px;font-size:14px;}
.dossier :deep(:is(input,select)){color:#2c312b;background:#fff7e5;}
.dossier :deep(:is(h2,h3,strong)){color:var(--sheet-ink);}
.dossier :deep(small){color:#5f503b;font-size:13px;}
.dossier :deep(button:not(:disabled):not(.primary):hover){background:#ead4a9;color:#4a3425;border-color:#906534;}
.dossier :deep(button[aria-pressed=true]:not(:disabled)),.dossier nav button[aria-pressed=true]{background:#28493f;color:#fff1ce;border-color:#253d33;}
.dossier :deep([aria-pressed=true] :is(small,strong,b)){color:inherit;}
.dossier :deep(:focus-visible){outline:2px solid #82371c;outline-offset:1px;}
.dossier :deep(dialog){background:#f6ebcf;color:var(--sheet-ink);}
.dossier :deep(.primary){color:#fff7e1;background:var(--sheet-red);}
.dynasty .seal-tab {position:absolute;right:0;top:38%;z-index:3;display:flex;align-items:center;flex-direction:column;gap:6px;border:2px solid #a18755;border-radius:8px 0 0 8px;background:#173831;color:#f3ddb0;font:bold 19px var(--brush);padding:12px 7px;box-shadow:0 4px 10px #24180655;}
.seal-tab span:first-of-type {writing-mode:vertical-rl;letter-spacing:3px;}
.seal-tab b {font:14px sans-serif;background:#923423;color:white;padding:3px 6px;border-radius:12px;}
.filters,.targets,.subtitle {display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin:6px 0;}
.subtitle{justify-content:space-between;}
.hint,.outcome {font-size:14px;color:#51432e;}
.filters select,.filters input {flex:1 1 110px;width:110px;}
.targets {padding-bottom:8px;border-bottom:1px solid var(--sheet-line);}
.targets small{margin-right:5px;}
article {padding-block:10px;border-bottom:1px dotted #9f815b;}
.unfold-enter-active,.unfold-leave-active{transition:transform .18s ease,opacity .16s;}
.unfold-enter-from,.unfold-leave-to{transform:translateX(92%);opacity:0;}
@media(max-width:839px){
  .dossier{top:auto;bottom:6px;left:10px;right:10px;width:auto;height:calc(53% - 10px);grid-template-rows:10px auto minmax(0,1fr) auto 10px;}
  .dossier nav{margin-top:4px;padding-bottom:3px;}
  .roller{height:10px;margin-inline:-4px;}
  .folio{padding:7px;}
  .unfold-enter-from,.unfold-leave-to{transform:translateY(90%);}
  .war-room :deep(.field){padding:10px 50px calc(53cqh + 12px) 10px;}
  .war-room{container-type:size;}
}
@media(prefers-reduced-motion:reduce){.unfold-enter-active,.unfold-leave-active{transition:none;}}
</style>
