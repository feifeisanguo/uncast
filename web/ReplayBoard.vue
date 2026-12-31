<script setup lang="ts">
import { nextTick, onMounted, ref, useTemplateRef } from 'vue';
import type { ReplayId, ReplayPreset } from './atlas.ts';
import { frameNames, presetNames, scenarioNames, useReplay } from './composables/replay.ts';
import WorldMap from './WorldMap.vue';
import WorldShell from './WorldShell.vue';

const props = defineProps<{id: ReplayId; preset: ReplayPreset}>();
const emit = defineEmits<{menu: []}>();
const { frame, city, preset, selection, step, loading, error, seek, open, stocks } = useReplay(props.id, props.preset);
const modes = {overview: '综合', supply: '粮情', garrison: '驻军'};
const mode = ref<keyof typeof modes>('overview');
const focus = useTemplateRef<HTMLElement>('focus');
const name = (id: string) => /^[A-D]$/.test(id) ? `${id} 城` : id;
async function select(id: string) {
  if (!frame.value?.cities.some(c => c.id === id)) return;
  selection.value = id;
  await nextTick();
  focus.value?.focus({preventScroll: true});
  if (matchMedia('(max-width: 820px)').matches) focus.value?.scrollIntoView({block: 'nearest'});
}
async function switchPreset(next: ReplayPreset) {
  if (next === preset.value) return;
  await open(next);
  await nextTick();
  if (document.activeElement === document.body) {
    document.querySelector<HTMLElement>('.compare [aria-pressed=true], .load-state button')?.focus({preventScroll: true});
  }
}
onMounted(() => { void open(props.preset); });
</script>

<template>
  <a class="skip" href="#timeline">跳到史卷时间线</a>
  <a v-if="frame" class="skip" href="#roster">跳到可见城池</a>
  <WorldShell :title="scenarioNames[id]" edition="只读推演" :date="`${frameNames[step]} · 只读`">
    <template #actions>
      <button data-action="menu" class="menu-return" @click="emit('menu')">返回主菜单</button>
    </template>
    <div v-if="!frame" class="load-state" role="status">
      <template v-if="error">未取得完整的授权记录，未显示残缺史卷。<button @click="open(preset)">重新读取</button></template>
      <template v-else>正在整理本席史卷…</template>
    </div>
    <main v-else class="replay" aria-label="只读史卷">
    <div class="board">
      <div class="map-tools">
        <div role="group" aria-label="阅读模式">
          <button v-for="(label,key) in modes" :key="key" :data-mode="key" :aria-pressed="mode === key" @click="mode = key">{{ label }}</button>
        </div>
        <span>本席可见 {{ frame.cities.length }} 城</span>
      </div>
      <WorldMap v-if="city" :cities="frame.cities" :selected="city.id" :mode="mode" @select="select"/>
      <p v-else>本期没有可展示的城情。</p>
    </div>
    <aside aria-label="当期城情">
      <section ref="focus" tabindex="-1" class="ledger" aria-live="polite">
        <template v-if="city">
          <div class="label"><span>城情簿 · {{ frameNames[step] }}</span><span>{{ presetNames[preset] }}</span></div>
          <h2>{{ name(city.id) }}</h2>
          <dl class="numbers">
            <div><dt>仓粮</dt><dd>{{ city.grain }}</dd></div>
            <div><dt>城金</dt><dd>{{ city.gold }}</dd></div>
            <div><dt>民心</dt><dd>{{ city.cityMorale }}</dd></div>
            <div><dt>治安</dt><dd>{{ city.citySecurity }}</dd></div>
          </dl>
          <p :class="{'alert': city.shortage}">{{ city.shortage ? '已记录断粮' : '未记录断粮' }}<span v-if="!city.grain"> · 仓中无余粮</span></p>
          <h3>可见驻军</h3>
          <ul v-if="city.units.length">
            <li v-for="(unit,index) in city.units" :key="index">在列 {{ unit.troopCount }}　士气 {{ unit.morale }}　逃兵 {{ unit.deserted }}</li>
          </ul>
          <p v-else>本期没有获准的驻军记录。</p>
        </template>
        <p v-else>当前无可选城市。</p>
      </section>
      <section class="compare">
        <h3>换预设看同一时点</h3>
        <div role="group" aria-label="供给预设">
          <button v-for="(label,key) in presetNames" :key="key" :data-preset="key" :aria-pressed="preset === key" @click="switchPreset(key)">{{ label }}</button>
        </div>
        <p>两套预设各自从开局推演，不修改教学局。这里只显示当时获准的城情，仓空不等于欠付。</p>
      </section>
    </aside>
    </main>
    <nav id="timeline" class="timeline" aria-label="史卷时间线" tabindex="-1">
      <span>{{ city ? name(city.id) + ' · 仓粮' : '回看' }}</span>
      <button v-for="(label,i) in frameNames" :key="i" :data-frame="i" :disabled="loading || !frame" :aria-current="i === step ? 'step' : undefined" @click="seek(i)">{{ label }}<small v-if="frame && city">{{ stocks[i] === undefined ? '无记录' : stocks[i] + ' 粮' }}</small></button>
    </nav>
  </WorldShell>
</template>

<style scoped>
.load-state { flex: 1; display: grid; place-content: center; gap: 1rem; color: var(--paper); text-align: center; }
.board { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.board :deep(.atlas) { flex: 1; }
.map-tools, .label { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--muted); font-size: 14px; flex-wrap: wrap; }
.map-tools button { padding: 5px 15px; border-color: transparent; }
button[aria-pressed="true"], button[aria-current] { color: #ffe3a5; border-color: var(--bronze); background: #3c4639; box-shadow: inset 0 -3px #c6a568; }
.ledger, .compare { padding: clamp(14px, 1.6vw, 26px); }
.ledger { flex: 1; }
.ledger h2 { font-size: 32px; padding: 10px 0; color: var(--paper); }
.ledger h3 { color: #f2d399; margin: 14px 0 6px; }
.numbers { display: grid; grid-template-columns: repeat(2,1fr); gap: 6px; border-block: 1px solid var(--rule); padding: 10px 0; margin-bottom: 10px; }
.numbers div { display: flex; align-items: baseline; gap: 10px; }
.numbers dt { color: var(--muted); font-size: 14px; }
.numbers dd { font: bold 22px var(--brush); }
.ledger ul { list-style: none; margin: 0; padding: 0; max-height: 9rem; overflow: auto; }
.alert { color: #ffaa98; }
.compare { border-top: 1px solid var(--rule); background: #1a2926; }
.compare div { display: flex; gap: 8px; flex-wrap: wrap; margin: 12px 0; }
.compare button { flex: 1; padding: 6px; }
.compare p { color: var(--muted); font-size: 14px; }
.timeline { display: grid; grid-template-columns: auto repeat(6, 1fr); gap: 8px; align-items: center; padding: 12px; margin-top: 12px; border: 1px solid var(--rule); background: #1c2a28; }
.timeline span { color: #f2d399; font: 19px var(--brush); margin-inline: 10px; }
.timeline button { padding: 3px 4px; line-height: 1.35; }
.timeline small { display: block; font-size: 13px; }
@media(max-width:820px){.timeline { grid-template-columns: repeat(3,1fr); }.timeline span { grid-column: 1/-1; }.history-header .date { position: static; transform: none; }}
@media(max-width:480px){.map-tools button { padding-inline: 8px; }.map-tools span{font-size: 12px;}.timeline { gap: 4px; }}
</style>
