<script setup lang="ts">
import type { WeekReport } from './contract.ts';

defineProps<{ report: WeekReport }>();
</script>

<template>
  <strong v-if="report.paid < report.need" class="short">欠付</strong>
  <strong v-else class="full">足额</strong>
</template>
