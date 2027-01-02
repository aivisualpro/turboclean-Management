<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { CRM_STEPS, crmStepIndex } from '~/constants/crm-steps'

/** How far along a deal is: the 14 stages as five plain steps, with the real stage named. */
const props = withDefaults(defineProps<{ stage: string, big?: boolean, label?: boolean }>(), { label: true })
const at = computed(() => crmStepIndex(props.stage))
const state = (i: number) => i < at.value ? 'is-past' : i === at.value ? 'is-cur' : ''
</script>

<template>
  <span v-if="big && at >= 0" class="c-steps" role="img" :aria-label="`Step ${at + 1} of 5, ${CRM_STEPS[at]!.label}: ${stage}`">
    <span v-for="(s, i) in CRM_STEPS" :key="s.key" :class="state(i)"><span /><b><Check v-if="i < at" class="size-3.5" />{{ s.label }}</b><em v-if="i === at">{{ stage }}</em></span>
  </span>
  <span v-else-if="at >= 0" class="block" role="img" :aria-label="`Step ${at + 1} of 5: ${stage}`">
    <span class="c-segs"><span v-for="(s, i) in CRM_STEPS" :key="s.key" :class="state(i)" /></span>
    <span v-if="label" class="c-seg-label block">{{ stage }}</span>
  </span>
  <span v-else class="c-ended" :data-stage="stage">{{ stage === 'Nurture / Follow Up Later' ? 'Nurture, for later' : stage }}</span>
</template>

<style scoped>
.c-ended { display: inline-flex; align-items: center; min-height: 28px; padding: 2px 10px; border-radius: 8px; font-size: 14px; line-height: 20px; font-weight: 500; background: var(--c-off); color: var(--c-mid); }
.c-ended[data-stage="Won"] { background: var(--c-gtint); color: var(--c-green); }
</style>
