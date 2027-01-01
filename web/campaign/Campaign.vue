<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import HistoryBook from './HistoryBook.vue';
import { clockLabel, dateLabel, stages } from './orders.ts';
import HeroBook from '../HeroBook.vue';
import type { Person } from '../person.ts';
import { postCampaign, useCampaign } from './useCampaign.ts';
import Lobby from './Lobby.vue';
import Board from './Board.vue';

defineProps<{ standalone: boolean }>();
const emit = defineEmits<{ menu: [] }>();
const ui = useCampaign();
const { table, game, busy, seconds, error, draft } = ui;
const faction = computed(() => table.value?.atlas.factions.find(f => f.id === table.value?.seat));
const people = ref<Person[]>([]);
const year = computed(() => (ui.atlas.value?.year ?? 184) + Math.floor(((ui.atlas.value?.month ?? 2) - 1 + Math.floor((game.value?.week ?? 0) / 4)) / 12));
const help = ref<HTMLDialogElement>();
const picker = ref<HTMLInputElement>();
function selected() {
  const file = picker.value?.files?.[0];
  if (picker.value) picker.value.value = '';
  if (file) void ui.transfer(file);
}
let timer: number, poll: number;
onMounted(() => {
  void ui.restore();
  // The reference register contains future dates. Never preload it in a historical game.
  watch(()=>table.value?.code,async (code,_,onCleanup)=>{
    people.value=[];
    if(!code||table.value?.historical)return;
    let active=true;
    onCleanup(()=>{active=false;});
    try {
      const r=await postCampaign({op:'register'});
      if(active)people.value=r.people??[];
    } catch { if(active)error.value='人物志加载失败，重新进入剧本可重试。'; }
  },{immediate:true});
  timer = window.setInterval(() => ui.tick(), 500);
  poll = window.setInterval(() => { if (table.value) void ui.refresh(true); }, 2500);
});
onUnmounted(() => { clearInterval(timer); clearInterval(poll); });
function leave(menu: boolean) {
  if (busy.value || (draft.value.length && !window.confirm('离开会清除尚未确认的操作，仍要离开吗？'))) return;
  ui.lobby();
  if (menu) emit('menu');
}
</script>

<template>
  <section class="dynasty" :class="{ playing: game }" aria-label="黄巾之乱 · 六十城">
    <header class="court">
      <h1><span aria-hidden="true">漢</span> {{ game ? game.career?.name ?? game.history?.ruler ?? faction?.leader : '黄巾之乱' }}</h1>
      <div v-if="game && table" class="calendar">
        <strong>{{ dateLabel(table.atlas, game.week) }}</strong>
        <span>{{ game.career?.role ?? faction?.name }} · {{ stages[game.phase] }}</span>
        <span v-if="game.career && !game.career.ruling">{{ game.cities.find(c=>c.id===game?.career?.city)?.name }}</span>
        <span v-else class="holdings" :title="game.objective">{{game.cities.filter(c=>c.owner===table?.seat).length}} 城</span>
        <b :class="{ urgent: table.multiplayer && seconds <= 10 }">{{ clockLabel(seconds, table.multiplayer) }}</b>
      </div>
      <span v-else>六十城 · {{ table ? '候战' : '择席' }}</span>
      <nav>
        <HistoryBook v-if="game?.history" :history="game.history"/>
        <HeroBook v-else-if="!table?.historical && people.length" :year="year" :people="people"/>
        <template v-if="!standalone && game && !table?.multiplayer">
          <button :disabled="!ui.canExport.value" :title="draft.length ? '请先确认或移除草稿' : '下载完整私人世界，请勿分享'" @click="ui.transfer()">导出存档</button>
          <button :disabled="busy || ui.uncertain.value" @click="picker?.click()">导入存档</button>
        </template>
        <button @click="help?.showModal()">指引</button>
        <button v-if="table" :disabled="busy" @click="leave(false)">大厅</button>
        <button v-if="!standalone" data-action="menu" :disabled="busy" @click="leave(true)">主菜单</button>
      </nav>
    </header>
    <div v-if="error" class="notice" role="status">{{ error }} <button :disabled="busy" @click="ui.restore()">{{ table ? '同步原局' : '重试恢复' }}</button></div>
    <Board v-if="table && game" :key="table.code + ':' + table.seat" :ui="ui" :table="table" :game="game" :seat-name="game.career?.name ?? faction?.name ?? table.seat" @lobby="leave(false)"/>
    <Lobby v-else :ui="ui" :local="!standalone" @import-save="picker?.click()"/>
    <input v-if="!standalone" ref="picker" hidden type="file" accept=".json,application/json" aria-label="选择单机存档" @change="selected"/>
    <dialog ref="help" aria-label="初入乱世">
      <h2>初入乱世</h2>
      <p>一 · 选择势力。单机即刻开始，联机由房主开局。再次进入会尝试恢复本浏览器的席位。</p>
      <p v-if="game">{{ game.objective }}<br/>{{game.prompt}}</p>
      <p v-if="game?.history">历史长局 · 月令到「工艺」选一项研究。解锁后在合适城池造舰、编练。周令到驻军「地方推举」更换主将；两将同城后可在「师承与培养」授业。人物志只显示已登场者，死因标注为演义。</p>
      <p v-if="game?.history">「人生」处理际遇、婚配、养育与立嗣。人物开局可在此经营、结交与投效。婚配及亲缘是本局演义，并非史料。工艺页的舰队指挥可分船独航、补给和封锁港口。</p>
      <p>二 · 用沙盘工具切换势力、行政、军控与补给，按路类筛选。拖动平移，滚轮或双指缩放，点百分比看全图。粗线为多路共段，分岔不是城池。城域和远海岛礁仅为示意。</p>
      <p>三 · 点城看城情，点部队选出征目标。点命令即可选中，再点取消，改选同队命令直接替换。点卷轴右上角收起，点右侧书签展开。</p>
      <p>四 · 运粮、移驻和增援可点「沿图查看」，不自动下令。路径成本不等于抵达日期。周令可同时设战术方针和出征；临阵手令优先，无手令沿用有效方针，否则维持。核对后锁定，不可改令。</p>
      <button class="primary" autofocus @click="help?.close()">明白了</button>
    </dialog>
  </section>
</template>

<style>
.dynasty { display:flex; flex-direction:column; gap:10px; flex:1; min-width:0; padding-top:10px; --gold:#f1d190; --line:#85714e; --jade:#233c39; }
.dynasty.playing { position:fixed; inset:0; z-index:1; flex:none; gap:0; padding:0; height:100dvh; min-height:0; background:#172c29; }
body:has(.dynasty.playing) { overflow:hidden; }
.playing .court .holdings { color:#f6d598; border-left:1px solid #8f7c57; padding-left:14px; }
.playing .court .calendar {gap:14px;}
.playing .court .calendar strong {font-size:17px;}
.playing .court h1 {font-size:22px;}
.playing .court nav>button {font-size:14px;min-height:38px;}
@media(max-width:600px){.playing .court h1 {display:none}.playing .court nav{width:100%;justify-content:space-between}.playing .court .calendar{gap:5px}.playing .court .calendar strong{font-size:15px}.playing .court .holdings{display:none}}
.dynasty :is(button,input,select,textarea) { min-height:44px; border:1px solid var(--line); padding:6px 11px; color:inherit; font:inherit; border-radius:3px; }
.dynasty :is(input,select,textarea) { background:#101f1f; min-width:0; max-width:100%; }
.dynasty button:not(:disabled):hover, .dynasty [aria-pressed=true] { background:#36564d; border-color:var(--gold); color:#ffe0a0; }
.dynasty button:disabled { cursor:not-allowed; opacity:.58; }
.dynasty .primary { color:#fff0ce; background:#903b2a; border-color:#dfac73; font-weight:bold; }
.dynasty .primary:not(:disabled):hover { background:#a24733; }
.dynasty :focus-visible { outline:3px solid #f8c36d; outline-offset:1px; }
.dynasty small { color:#d9c9ad; font-size:14px; }
.dynasty :is(h2,h3,strong) { color:var(--gold); }
.dynasty dialog { max-width:min(510px,94vw); max-height:85dvh; color:inherit; border:3px double var(--bronze); padding:22px; background:#192c29; }
.dynasty dialog::backdrop { background:#061311bd; }
.dynasty dialog p { margin-block:14px; }
.dynasty .court,.dynasty .notice { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; padding:7px 14px; background:linear-gradient(110deg,#1c3237,#172827); border-block:1px solid var(--line); }
.dynasty .court { position:sticky; top:0; z-index:3; }
.dynasty .notice { color:#ffe0af; background:#402e24; }
.court h1 { font-size:clamp(19px,2vw,32px); letter-spacing:.08em; }
.court h1 span { font-size:19px; border:3px double #f4bc85; padding:3px; background:#913b29; }
.court nav,.court .calendar { display:flex; align-items:center; gap:6px; }
.court nav { flex-wrap:wrap; }
.court .calendar { gap:clamp(8px,1.8vw,30px); flex-wrap:wrap; font-size:clamp(15px,1.2vw,19px); }
.calendar strong { font-family:var(--brush); font-size:1.18em; }
.calendar .urgent { color:#ffab8a; }
@media(max-width:960px), (max-height:600px) {
  .dynasty.playing { min-height:0; }
  .dynasty .court { padding:5px 6px; gap:4px; font-size:14px; }
  .court .calendar { order:3; width:100%; justify-content:space-between; font-size:14px; gap:4px; }
  .court .calendar strong { font-size:15px; }
  .dynasty .court button { padding-inline:6px; }
}
</style>
