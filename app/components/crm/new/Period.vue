<script setup lang="ts">
/** The period a page is about. "Custom" opens two dates beside it. */
defineProps<{ ranges: readonly { key: string, label: string }[] }>()
const range = defineModel<string>({ required: true })
const from = defineModel<string>('from')
const to = defineModel<string>('to')
</script>

<template>
  <div class="contents">
    <select v-model="range" class="c-select" aria-label="Period"><option v-for="r in ranges" :key="r.key" :value="r.key">{{ r.key === 'custom' ? 'Pick dates' : r.label }}</option></select>
    <template v-if="range === 'custom'">
      <input v-model="from" type="date" class="c-input c-chip-input" aria-label="From">
      <span class="self-center c-mid">to</span>
      <input v-model="to" type="date" class="c-input c-chip-input" aria-label="To" :min="from">
    </template>
  </div>
</template>
