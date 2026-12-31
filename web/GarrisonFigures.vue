<script setup lang="ts">
import type { ReliefView } from './contract.ts';

defineProps<{ garrison: ReliefView['garrison'] }>();
</script>

<template>
  <dl class="figures">
    <div><dt>在列守军</dt><dd>{{ garrison.troopCount }}</dd></div>
    <div><dt>士气</dt><dd>{{ garrison.morale }}</dd></div>
    <div><dt>逃兵</dt><dd>{{ garrison.deserted }}</dd></div>
  </dl>
</template>
