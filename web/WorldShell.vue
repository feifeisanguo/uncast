<script setup lang="ts">
defineProps<{
  title: string;
  edition: string;
  date: string;
  role?: string | undefined;
}>();
</script>

<template>
  <div class="world-shell">
    <header class="mast">
      <div class="identity">
        <span class="seal" aria-hidden="true">未落</span>
        <h1>{{ title }}</h1>
        <span v-if="role" class="seat-card" aria-label="本席身份">
          <span>本席</span><b>{{ role }}</b>
        </span>
        <span class="edition">{{ edition }}</span>
      </div>
      <div class="date">{{ date }}</div>
      <div class="mast-actions">
        <slot name="actions"/>
      </div>
    </header>
    <slot name="notice"/>
    <slot/>
  </div>
</template>

<style scoped>
.world-shell {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.seat-card {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 1px 8px;
  border: 1px solid var(--rule);
  background: #1b2d29;
  color: #f2d399;
  font-size: 13px;
  white-space: nowrap;
}
.seat-card span { color: var(--muted); }
.seat-card b { font-weight: 600; letter-spacing: .08em; }
@media (max-width: 660px) {
  .seat-card { order: 4; }
}
</style>
