<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import type { CityIntel, Gazette, Front } from '../campaign.ts';
import type { CampaignUI } from './useCampaign.ts';
import OrderList from './OrderList.vue';
const props = defineProps<{ city:CityIntel; atlas:Gazette; game:Front; ui?:CampaignUI; previewId?:string }>();
const emit = defineEmits<{ unit:[id:string]; orders:[]; preview:[id:string] }>();
const faction = (id:string) => props.atlas.factions.find(f => f.id === id)?.name ?? (id || '未明');
const cityName = (id:string) => props.atlas.cities.find(c => c.id === id)?.name ?? id;
const d = computed(() => props.city.details);
const local = computed(() => props.game.choices.filter(c => c.city === props.city.id));
const policies = computed(() => props.game.phase === 'month' ? local.value.filter(c => c.group === '内政') : []);
const destinations = reactive(new Map<string,string>());
watch([() => props.game.window, () => props.city.id], () => destinations.clear());
const units = computed(() => props.game.units.filter(u => u.city === props.city.id).map(u => {
  const choices = props.ui && props.game.phase === 'week' ? local.value.filter(c => c.unit === u.id) : [];
  const duties = choices.filter(c => c.group === '军务' && !c.target);
  const standing = choices.filter(c => c.group === '战术方针');
  const marches = choices.filter(c => c.target && ['出征','围城','行军'].includes(c.group));
  const targets = [...new Set([...marches.filter(c=>c.group==='出征'),...marches].map(c => c.target!))];
  const selected = marches.find(c => props.ui?.draft.value.some(o => o.id === c.id));
  const target = destinations.get(u.id) ?? selected?.target ?? targets[0];
  const works=props.game.works;
  const gear=works?.equipped.filter(e=>e.unitId===u.id).map(e=>works.gear.find(g=>g.id===e.gearId)?.name).filter(Boolean).join(' · ');
  return { u, gear, duties, standing, targets, target, actions:marches.filter(c => c.target === target) };
}));
</script>
<template>
  <section class="city-sheet">
    <h2>{{ city.name }} <small>{{ city.region }}</small></h2>
    <div class="control"><span>法理 <b>{{ faction(city.owner) }}</b></span><span>军控 <b>{{ faction(city.military) }}</b></span><span>行政 <b>{{ faction(city.administration) }}</b></span></div>
    <template v-if="ui && policies.length">
      <h3>本月方针 <small>点选一项，再点取消</small></h3>
      <div class="quick"><OrderList compact :ui="ui" :game="game" :choices="policies"/></div>
    </template>
    <details :open="game.phase !== 'week'">
      <summary>仓廪与民生 <small v-if="d">粮 {{ d.grain }} · 金 {{ d.gold }} · {{ d.policy }}</small></summary>
      <div v-if="d" class="stats">
        <span>存粮 <b>{{ d.grain }}</b>{{ d.grain === 0 ? ' · 空仓' : '' }}</span><span>军粮 <b>{{ d.shortage ? '欠付' : '未欠付' }}</b></span>
        <span>府金 <b>{{ d.gold }}</b></span><span>人口 <b>{{ d.population }}</b></span>
        <span>民心 <b>{{ d.morale }}</b></span><span>城防 <b>{{ d.defense }}</b></span>
        <span>农业 <b>{{ d.agriculture }}</b></span><span>商业 <b>{{ d.commerce }}</b></span>
        <span>治安 <b>{{ d.security }}</b></span><span>政令 <b>{{ d.policy }}</b></span>
      </div>
      <p v-else>本席未获城内详情。</p>
    </details>
    <h3>驻军 <small>点部队查看全部操作</small></h3>
    <p v-if="!units.length">没有可见部队</p>
    <section v-for="{u,gear,duties,standing,targets,target,actions} in units" :key="u.id" class="unit">
      <button type="button" class="troop" @click="emit('unit',u.id)">
        <strong>{{ u.name }} · {{ u.type }}</strong>　{{ u.status }} →<br/>
        <template v-if="gear">军备 · {{ gear }}<br/></template>
        兵力 {{ u.troops }}　士气 {{ u.morale }}<br/>
        <small>伤 {{ u.wounded }}　溃 {{ u.routed }}　亡 {{ u.dead }}</small>
      </button>
      <div v-if="ui && duties.length" class="quick"><OrderList compact :ui="ui" :game="game" :choices="duties"/></div>
      <details v-if="ui && local.some(c=>c.group==='任将' && c.unit===u.id)" class="nominees">
        <summary>地方推举 <small>更换本部主将，不转让主公席位</small></summary>
        <OrderList compact :ui="ui" :game="game" :choices="local.filter(c=>c.group==='任将' && c.unit===u.id)"/>
      </details>
      <details v-if="ui && standing.length" class="standing">
        <summary>战术方针 <small>可与出征同时下达</small></summary>
        <OrderList compact :ui="ui" :game="game" :choices="standing"/>
      </details>
      <template v-if="ui && targets.length">
        <label>出征 / 行军目标
          <select :value="target" :disabled="!ui.editable.value" @change="destinations.set(u.id,($event.target as HTMLSelectElement).value);emit('preview','')">
            <option v-for="id in targets" :key="id" :value="id">{{ cityName(id) }}</option>
          </select>
        </label>
        <OrderList compact :ui="ui" :game="game" :choices="actions" :preview-id="previewId" @preview="emit('preview',$event)"/>
      </template>
    </section>
    <button v-if="local.length" type="button" class="more" @click="emit('orders')">查看本城全部操作 →</button>
  </section>
</template>
<style scoped>
.city-sheet { color:var(--sheet-ink,#332a20); overflow-wrap:anywhere; font-size:14px; }
h2,h3 { margin:8px 0 4px; }
small { font-size:13px; font-weight:400; }
.control,.stats,.quick { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:2px 6px; }
.control { display:flex; flex-wrap:wrap; justify-content:space-between; }
.stats span { display:flex; justify-content:space-between; padding:3px; border-bottom:1px dotted var(--sheet-line,#bcaa8a); }
summary { cursor:pointer; padding:10px 0; }
.unit,details { border-top:1px solid var(--sheet-line,#bcaa8a); margin-top:6px; }
.city-sheet button,.city-sheet select { background:transparent; color:inherit; border:1px solid var(--sheet-line,#bcaa8a); padding:6px; }
.city-sheet .troop { width:100%; text-align:left; line-height:1.45; border:0; }
label { display:flex; align-items:center; gap:8px; margin-top:4px; }
select { flex:1; min-width:0; font-size:16px; }
.city-sheet .more { width:100%; margin-top:8px; color:var(--sheet-red,#883423); }
</style>
