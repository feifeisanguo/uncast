<script setup lang="ts">
import { computed } from 'vue';
import type { Front } from '../campaign.ts';
import type { MentorshipView } from '../mentorship.ts';
import type { CampaignUI } from './useCampaign.ts';
import OrderList from './OrderList.vue';

const props = defineProps<{ game:Front & {mentorship?:MentorshipView}; ui:CampaignUI; city:string }>();
const journal = computed(() => props.game.mentorship);
const officers = computed(() => journal.value?.commanders.filter(p => p.cityId === props.city) ?? []);
const officer = (id:string|null) => journal.value?.commanders.find(p => p.unitId === id);
const cityName = (id?:string) => props.game.cities.find(c => c.id === id)?.name;
const courses = computed(() => journal.value?.courses.filter(c => officer(c.studentUnitId)?.cityId === props.city) ?? []);
const choices = computed(() => props.game.choices.filter(c => c.group === '授业' && c.city === props.city));
const move = computed(() => journal.value?.moves.find(m => m.toCityId === props.city));
</script>
<template>
  <details v-if="journal && officers.length" class="mentorship">
    <summary>师承与培养 · {{ officers.length }} 将
      <b v-if="courses.length">在学 {{ courses.length }}</b>
      <b v-else-if="choices.length">可授业</b>
      <b v-else-if="move">移驻建议</b>
    </summary>
    <p v-for="p in officers" :key="p.personId">
      <strong>{{ p.name }} · 统率 {{ p.leadership }}</strong><span v-if="p.leadership > p.base">（原 {{ p.base }}）</span>
      <br/>可传：{{ p.teachableSkill }} · {{ p.tactic }}
      <template v-if="p.completedWeek !== null"><br/>第 {{ p.completedWeek + 1 }} 周结业<span v-if="p.teacherUnitId"> · 师从{{ officer(p.teacherUnitId)?.name }}</span><br/>习得：{{ p.skill }} · {{ p.technique }}</template>
      <template v-if="p.interruptedWeek !== null"><br/>第 {{ p.interruptedWeek + 1 }} 周中断，未获新传承。</template>
    </p>
    <p v-for="c in courses" :key="c.studentUnitId" class="progress">
      {{ officer(c.studentUnitId)?.name }} 师从 {{ officer(c.teacherUnitId)?.name }} · 预计第 {{ c.startWeek + 2 }} 周末结业
    </p>
    <p>师徒须同城驻防两周，每人限一课。交战、出征、无兵或换将会中断。</p>
    <p v-if="move">建议在周令选「行军 → 移驻」，将{{ cityName(officer(move.unitId)?.cityId) }}的{{ officer(move.unitId)?.name }}调入{{ cityName(city) }}，与{{ officer(move.partnerUnitId)?.name }}同驻。请勿选增援。</p>
    <OrderList v-if="choices.length" compact :game="game" :ui="ui" :choices="choices"/>
    <p v-else-if="!move && !courses.length">周令时可为同城的两位空闲主将安排授业。</p>
  </details>
</template>
<style scoped>
.mentorship { margin-top:8px; border-top:1px solid var(--sheet-line); font-size:14px; overflow-wrap:anywhere; }
summary { cursor:pointer; padding:10px 0; font-weight:bold; }
summary b { margin-left:8px; color:var(--sheet-red); }
p { margin-bottom:6px; line-height:1.5; }
.progress { border-left:3px solid #326451; padding-left:7px; }
</style>
