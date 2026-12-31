<script setup lang="ts">
import {computed} from 'vue';
import type {traces} from './cartography.ts';
import {highlightedRoutes,routePaths} from './routePaths.ts';

const props=defineProps<{
  routes:readonly ReturnType<typeof traces>[number][];
  selectedKey?:string|undefined;
  highlightedKeys?:readonly string[]|undefined;
  scale:number;
}>();
// Host polling replaces DTOs, not the authored city coordinates. Cache the mesh
// while the ordered list of visible route objects is unchanged.
const ink=computed(()=>routePaths(props.routes));
const strokes=computed(()=>[...ink.value.trunks,...ink.value.branches]);
const selected=computed(()=>highlightedRoutes(ink.value,props.selectedKey,props.highlightedKeys));
const tuning={land:'陆',water:'水',ford:'渡',pass:'关',unspecified:'?'};
</script>
<template>
  <g data-roads fill="none" stroke-linecap="round" stroke-linejoin="round">
    <!-- Lay down the paper rim first: no branch cuts a notch in its siblings. -->
    <g opacity=".85" pointer-events="none">
      <path v-for="s in strokes" :key="s.key" :d="s.ink?.rim ?? s.path" :fill="s.ink?'#fff5d7':'none'"
        :stroke="s.ink?'none':'#fff5d7'" :stroke-width="s.kind==='ford'?6:4.6"/>
    </g>
    <path v-for="t in ink.trunks" :key="t.key" :data-trunk="t.kind" :d="t.ink?.body" :class="[t.kind,'brush']">
      <title>{{ t.title }}</title>
    </path>
    <g v-for="r in ink.branches" :key="r.key" :data-road="r.kind" :class="r.kind">
      <title>{{ r.title }}</title>
      <path v-if="r.ink" :d="r.ink.body" class="brush"/>
      <path v-else :d="r.path" class="line"/>
    </g>
    <g fill="#c5ebec" pointer-events="none">
      <template v-for="s in strokes" :key="s.key">
        <path v-if="s.ink?.current" :d="s.ink.current"/>
      </template>
    </g>
    <path v-for="r in selected" :key="r.key" :data-highlight="r.key" :d="r.fullPath" class="highlight" pointer-events="none" stroke="#a12a1b" stroke-width="4"/>
    <g v-for="r in ink.branches" :key="'hint:'+r.key" pointer-events="none">
      <use v-if="r.kind!=='land'&&r.kind!=='unspecified'" :href="'#route-'+r.kind" :x="r.x" :y="r.y"/>
      <text v-if="r.kind!=='land'" :x="r.x+10" :y="r.y-6" :opacity="scale>1.6?1:0" font-size="11" stroke="#fff1cc" stroke-width="3" fill="#2e3937">{{ tuning[r.kind] }}</text>
    </g>
  </g>
</template>
<style scoped>
.land {--ink:#926738}
.pass {--ink:#924620}
.water {--ink:#1c7098}
.brush {fill:var(--ink);stroke:var(--ink);stroke-width:.45}
.ford .line {stroke:#215d60;stroke-width:4;stroke-dasharray:1 6}
.unspecified .line {stroke:#696257;stroke-width:2.4;stroke-dasharray:7 5}
text {font-family:var(--brush);font-weight:900;paint-order:stroke;pointer-events:none}
@media (prefers-reduced-motion:no-preference){
  text {transition:opacity .18s ease}
  .highlight {animation:mark .18s ease-out}
}
@keyframes mark {from {opacity:0}}
</style>
