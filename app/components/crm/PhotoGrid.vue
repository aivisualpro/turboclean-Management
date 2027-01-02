<script setup lang="ts">
import type { CrmAudit } from '~/composables/useCrmDealerships'

/** Every used car as one square; the amber ones have no photo. Big lots are drawn to scale with at most 120 squares. */
const props = defineProps<{ audit: CrmAudit }>()
const used = computed(() => props.audit.usedTotal > 0)
const total = computed(() => used.value ? props.audit.usedTotal : props.audit.totalVehicles)
const missing = computed(() => Math.min(total.value, used.value ? props.audit.usedMissingPhotos : props.audit.totalMissingPhotos))
const each = computed(() => Math.max(1, Math.ceil(total.value / 120)))
const squares = computed(() => Math.ceil(total.value / each.value))
const amber = computed(() => missing.value ? Math.max(1, Math.round(missing.value / each.value)) : 0)
defineExpose({ used })
</script>

<template>
  <div v-if="total">
    <p class="c-mid mb-3"><b class="font-semibold" :class="missing ? 'c-warn' : ''">{{ missing }}</b> of {{ total }}<slot /></p>
    <div class="grid gap-[3px]" style="grid-template-columns: repeat(24, minmax(0, 1fr))" role="img" :aria-label="`${missing} of ${total} ${used ? 'used ' : ''}cars have no photo`">
      <span v-for="n in squares" :key="n" class="aspect-square rounded-[3px]" :style="{ background: n <= amber ? 'var(--c-abar)' : 'var(--c-photo)' }" />
    </div>
    <p v-if="each > 1" class="c-mute mt-2">One square is {{ each }} cars</p>
  </div>
  <p v-else class="c-mid">No cars were found<slot /></p>
</template>
