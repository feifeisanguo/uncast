<script setup lang="ts">
import { nextTick, ref, shallowRef } from 'vue';
import type { ReplayId, ReplayPreset } from './atlas.ts';
import Campaign from './campaign/Campaign.vue';
import ScenarioMenu from './ScenarioMenu.vue';
import ReliefGame from './ReliefGame.vue';
import MandateGame from './MandateGame.vue';
import ReplayBoard from './ReplayBoard.vue';

const campaignOnly = document.querySelector('meta[name="campaign-only"]')?.getAttribute('content') === 'true';
const titles = { campaign: '黄巾之乱 · 六十城', play: '孤城待援', replay: '史卷回看', mandate: '巨鹿来令' };
const scene = ref<'menu' | keyof typeof titles>(campaignOnly ? 'campaign' : 'menu');
if (campaignOnly) document.title = titles.campaign + ' · 未落';
const visited = ref(false);
const selection = shallowRef<{ id: ReplayId; preset: ReplayPreset }>();
let returnTarget: HTMLElement | undefined;

async function openScene(destination: keyof typeof titles) {
  returnTarget = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  if (destination === 'play') visited.value = true;
  scene.value = destination;
  document.title = `${titles[destination]} · 未落`;
  await nextTick();
  window.scrollTo(0, 0);
  document.querySelector<HTMLElement>('[data-action="menu"]')?.focus({ preventScroll: true });
}

function replay(id: ReplayId, preset: ReplayPreset) {
  selection.value = { id, preset };
  void openScene('replay');
}

async function menu() {
  scene.value = 'menu';
  document.title = '未落 · 选取剧本';
  await nextTick();
  if (returnTarget?.isConnected && returnTarget !== document.body) returnTarget.focus();
  else document.querySelector<HTMLElement>('[data-action="play"]')?.focus();
  returnTarget = undefined;
}
</script>

<template>
  <!-- Opening a menu or replay must not even create a playable session. Keep
       the teaching desk alive only after the player deliberately enters it. -->
  <KeepAlive include="ScenarioMenu,ReliefGame">
    <ScenarioMenu v-if="scene === 'menu'" :resume="visited" @campaign="openScene('campaign')" @play="openScene('play')" @mandate="openScene('mandate')" @replay="replay"/>
    <Campaign v-else-if="scene === 'campaign'" :standalone="campaignOnly" @menu="menu"/>
    <ReliefGame v-else-if="scene === 'play'" @menu="menu"/>
    <MandateGame v-else-if="scene === 'mandate'" @menu="menu"/>
    <ReplayBoard v-else-if="selection" :id="selection.id" :preset="selection.preset" @menu="menu"/>
  </KeepAlive>
</template>

<style>
.mast .menu-return { border-color: #97825b; font-size: 14px; padding-inline: 12px; }
@media (max-width: 920px) {
  .mast .date { position: static; transform: none; font-size: 18px; }
  .mast .date::before, .mast .date::after { display: none; }
}
@media (max-width: 660px) {
  .mast .mast-actions { gap: 4px; }
  .mast .menu-return, .mast #help { padding-inline: 6px; }
  .mast #refresh svg { display: none; }
}
</style>
