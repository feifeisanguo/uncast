<script setup lang="ts">
import { ref } from 'vue';
import type { ReplayId, ReplayPreset } from './atlas.ts';
import { presetNames, scenarioNames } from './composables/replay.ts';

defineProps<{resume: boolean}>();
const emit = defineEmits<{campaign: []; play: []; mandate: []; replay: [id: ReplayId, preset: ReplayPreset]}>();
const id = ref<ReplayId>('reserve');
const preset = ref<ReplayPreset>('standard');
const intros: Record<ReplayId, string> = {
  ford: 'C 城仓空，渡路渐阻。没有援粮，守军能撑多久？',
  reserve: 'C 城存粮九份。换一种粮耗，仓空和断粮还会落在同一周吗？',
  atlas: '50 城、1448 席的固定样本。跟随一位势力主，只看本席获准的城情。',
};
</script>

<template>
  <section class="opening" aria-label="未落主菜单">
    <div class="painting">
      <svg aria-hidden="true" class="distant" viewBox="0 0 180 112"><use href="#city-B"/></svg>
      <svg aria-hidden="true" class="citadel" viewBox="0 0 180 112"><use href="#city-C"/></svg>
      <div class="inscription"><h1>未落</h1><span>一令之间</span></div>
      <p>粮未至，城未落。</p>
    </div>
    <div class="scroll">
      <button class="dispatch flagship" data-action="campaign" @click="emit('campaign')">
        <span class="stamp" aria-hidden="true">漢</span>
        <span><small>主剧本　／　单机 · 联机</small><strong>黄巾之乱 · 六十城</strong>择一方诸侯，掌军政，定山河。</span>
        <span aria-hidden="true">→</span>
      </button>
      <section class="lesson" aria-labelledby="lesson-title">
        <div class="eyebrow">亲自下令 <span>单机教学 · 一月</span></div>
        <h2 id="lesson-title">孤城待援</h2>
        <p>四城之间，百人守城。每周决定从 A 城调多少粮，或暂不发令。</p>
        <button class="begin" data-action="play" @click="emit('play')">{{ resume ? '继续教学局' : '进入教学局' }}<span aria-hidden="true"> →</span></button>
      </section>
      <button type="button" class="dispatch" data-action="mandate" @click="emit('mandate')">
        <span class="stamp" aria-hidden="true">令</span>
        <span><small>184 年二月 · 人物短局</small><strong>巨鹿来令</strong>扮演刘辟，答复张角的军令。</span>
        <span aria-hidden="true">→</span>
      </button>
      <section class="archive" aria-label="只读推演选择">
        <div class="eyebrow">翻阅史卷 <span>只读 · 不改变教学局</span></div>
        <div class="chapters" role="group" aria-label="选择剧本">
          <button v-for="(name,key) in scenarioNames" :key="key" :data-scenario="key" :aria-pressed="id === key" @click="id = key">{{ name }}</button>
        </div>
        <p class="intro" aria-live="polite">{{ intros[id] }}</p>
        <div class="policies" role="group" aria-label="供给预设">
          <button v-for="(name,key) in presetNames" :key="key" :data-preset="key" :aria-pressed="preset === key" @click="preset = key"><span aria-hidden="true">{{ preset === key ? '◆' : '◇' }}</span>{{ name }}</button>
        </div>
        <button class="read" data-action="replay" @click="emit('replay', id, preset)">观看推演</button>
      </section>
    </div>
  </section>
</template>

<style scoped>
.opening { flex: 1; display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(420px, 1fr); margin-top: 16px; border: 1px solid #a4824a; background: linear-gradient(135deg,#324740,#132321 84%); outline: 1px solid #ae925a80; outline-offset: -6px; }
.painting { position: relative; isolation: isolate; overflow: hidden; margin: 9px 0 9px 9px; color: #24332c; background: #e4d4b2 url('/landscape.svg') center / cover; box-shadow: inset 0 0 50px #54371170; }
.painting::before { content:''; position:absolute; inset:0; background:radial-gradient(ellipse at 47% 40%,#f4e6c9f0 4%,#ecdfc08c 34%, transparent 68%); z-index:-1; }
.painting svg { position:absolute; color:#874335; stroke:#473429; stroke-width:1.4; fill:#342a21; z-index:-1; }
.distant { width:22%; left:5%; top:30%; opacity:.55; }
.citadel { width:clamp(200px, 52%, 630px); right:1%; bottom:4%; filter:drop-shadow(1px 7px 4px #4d3a2440); }
.inscription {position:absolute; top: 36%; left: 48%; transform: translate(-50%,-50%); display:flex; gap:14px; align-items:end; flex-direction:row-reverse; }
h1 { writing-mode:vertical-rl; font-size:clamp(92px, 11vw, 190px); line-height:1.1; letter-spacing:.06em; font-weight:800; text-shadow:2px 2px #f2e8c5; }
.inscription span { writing-mode:vertical-rl; color:#fff1cc; font:20px var(--brush); background:#933526; padding:8px 4px; border:3px double #f8daa8; transform:rotate(-4deg); margin-bottom:12px; }
.painting p { position:absolute; bottom:8%; left:8%; padding:3px 6px; background:#eedebcbd; font: bold clamp(17px,1.6vw,28px) var(--brush); letter-spacing:.13em; }
.scroll { align-self:center; width:100%; max-width:680px; justify-self:center; padding:clamp(24px,3.3vw,68px); }
.eyebrow { display:flex; justify-content:space-between; gap:8px; align-items:center; color:#eccb89; font-size:15px; letter-spacing:.1em; }
.eyebrow span { font-size:13px; color:var(--muted); letter-spacing:.04em; }
h2 { font-size:clamp(29px,3.3vw,52px); letter-spacing:.12em; margin:12px 0; }
.scroll p { color:#e7ddc9; line-height:1.8; }
.begin, .read { width:100%; margin-top:16px; font: bold 20px var(--brush); letter-spacing:.12em; padding-block:13px; color:#ffedc5; }
.begin { background:#913427; box-shadow:inset 0 0 0 3px #913427,inset 0 0 0 4px #e8ab736b; }
.begin:hover { background:#a2442e; }
.dispatch { display:grid; grid-template-columns:auto 1fr auto; text-align:left; align-items:center; width:100%; margin-top:18px; gap:14px; padding:12px 16px; border-color:#a48653; background:#192825; font-size:14px; }
.dispatch:hover { background:#35463d; }
.dispatch small { display:block; color:var(--muted); }
.dispatch strong { font:bold 22px var(--brush); color:#f5d99c; display:block; margin:2px 0; }
.stamp { font:24px var(--brush); color:#f5d99c; border:3px double #de8866; padding:3px 6px; background:#832f25; transform:rotate(-4deg); }
.dispatch.flagship { margin:0 0 24px; padding-block:18px; border:3px double #dcba78; background:linear-gradient(105deg,#712c24,#49251e); }
.flagship:hover { background:#85382b; }
.flagship strong { font-size:clamp(21px,2vw,32px); color:#ffedc5; }
.flagship small { color:#f4d499; }
.archive { margin-top:clamp(18px,3vh,36px); border-top:1px solid #98794e; padding-top:clamp(16px,2vh,28px); }
.chapters,.policies { display:flex; gap:6px; margin:12px 0; }
.chapters button,.policies button { flex:1; padding:6px 2px; border:1px solid transparent; font-size:clamp(14px,1.15vw,18px); }
.chapters button { border-bottom-color:var(--rule); font-family:var(--brush); font-weight:bold; }
.chapters [aria-pressed=true] { color:#ffdc9d; border-color:var(--bronze); background:#57452b66; box-shadow:inset 0 -2px var(--bronze); }
.intro { min-height:3.6em; font-size:15px; }
.policies { margin:10px 0 0; }
.policies button { font-size:15px; text-align:left; }
.policies [aria-pressed=true] { color:#ffda91; }
.policies span { margin-right:6px; }
.read { margin-top:6px; }
@media(max-width:820px){
  .opening { grid-template-columns:1fr; grid-template-rows:auto 1fr; margin-top:8px; }
  .painting { min-height:clamp(128px,24svh,250px); margin:8px 8px 0; }
  .inscription { top:50%;left:9%;transform:translateY(-50%);flex-direction:row;gap:5px; }
  h1 { writing-mode:horizontal-tb; font-size:clamp(48px,13vw,88px); }
  .inscription span {font-size:13px; margin:0; padding:4px 2px;}
  .painting p,.distant {display:none;}
  .citadel { width:min(45%,280px); bottom:4%; }
  .scroll {padding:20px clamp(16px,5vw,40px) 26px;}
  h2 { margin:6px 0; }
  .begin,.read {padding-block:10px;}
  .archive {margin-top:20px;padding-top:16px;}
}
</style>
