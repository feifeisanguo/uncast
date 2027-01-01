<script setup lang="ts">
import { computed } from 'vue';
import type { Front } from '../campaign.ts';
import type { HouseholdView } from '../household.ts';
import type { CampaignUI } from './useCampaign.ts';
import OrderList from './OrderList.vue';

const props = defineProps<{ game:Front & {household?:HouseholdView}; ui:CampaignUI }>();
const home = computed(() => props.game.household);
const choices = computed(() => props.game.choices.filter(c => c.group === '家门'));
</script>
<template>
  <section v-if="home" class="household" aria-label="家门">
    <h3>家门 · {{ home.self.name }} <small>{{ home.self.age }} 岁</small></h3>
    <p>本局演义，婚配与亲缘均非史料。</p>
    <p v-if="home.parents.length">父母：{{ home.parents.map(p => (p.adoptive ? '养亲 ' : '') + p.name).join('、') }}</p>
    <p v-if="home.spouse">配偶：{{ home.spouse.name }} · {{ home.spouse.age }} 岁</p>
    <p v-else-if="home.self.age < 18">未满十八，不能成婚或收养。</p>
    <p v-else>{{ home.matches.length ? '尚未成婚，可在周令中择一成婚。' : '暂无应允婚配的合资格人选。' }}</p>
    <p v-if="home.dueMonths !== null" class="expecting">有孕 · {{ home.dueMonths === 0 ? '本月末临盆' : `预计 ${home.dueMonths} 个月后临盆` }}</p>
    <template v-if="home.children.length">
      <h4>子女与宗室推举</h4>
      <article v-for="p in home.children" :key="p.personId">
        <strong>{{ p.name }}</strong> · {{ p.adopted ? '养' : '亲生' }}{{ p.gender === '男' ? '子' : '女' }} · {{ p.age }} 岁
        <b v-if="!p.alive">已故</b>
        <template v-else>
          <b v-if="p.designated">立嗣</b><b v-if="p.personId === home.favoriteId">呼声最高</b>
          <p>教习 {{ p.lessons }}/8 次 · <template v-if="!p.adult">未成年，不得出仕</template>
            <template v-else-if="p.score === null">暂不参选</template><template v-else>宗室 {{ p.score }} 分</template>
          </p>
        </template>
      </article>
      <p>年满十八方能参选。政才、功绩、教习和立嗣影响顺位。交接时复核，已任职或同批故去者不接任。</p>
    </template>
    <details v-if="choices.length" open>
      <summary>家门周令 · {{ choices.length }}</summary>
      <OrderList compact :ui="ui" :game="game" :choices="choices"/>
    </details>
    <p v-else-if="game.phase !== 'week'">可在周令时安排家事。</p>
  </section>
</template>
<style scoped>
.household { border-top:1px solid var(--sheet-line); margin-top:10px; padding-top:8px; font-size:14px; line-height:1.55; overflow-wrap:anywhere; }
h3, h4, p { margin:0 0 5px; }
small { font-weight:normal; }
article { margin-block:6px; padding-left:8px; border-left:2px solid #326451; }
b, .expecting { color:var(--sheet-red); }
b { margin-left:6px; }
summary { cursor:pointer; padding:6px 0; font-weight:bold; }
</style>
