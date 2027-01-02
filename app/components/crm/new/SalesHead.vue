<script setup lang="ts">
/** The heading the pipeline pages share. */
defineProps<{ lead?: string }>()
const route = useRoute()
const { isMenuVisible } = usePermissions()
const TABS = [
  { label: 'Active', to: '/crm/new/pipeline', title: 'Pipeline' },
  { label: 'Won', to: '/crm/new/won', title: 'Won deals' },
  { label: 'Lost', to: '/crm/new/lost', title: 'Lost deals' },
  { label: 'Time in each step', to: '/crm/new/pipeline?tab=time', title: 'Pipeline' },
]
const tabs = computed(() => TABS.filter(t => isMenuVisible(t.title)))
const on = (to: string) => { const [p, q] = to.split('?'); return route.path === p && (q ? route.query.tab === 'time' : route.query.tab !== 'time') }
</script>

<template>
  <header class="c-head"><div><h1 class="c-h1">Pipeline</h1><p v-if="lead" class="c-mid">{{ lead }}</p></div><div v-if="$slots.action" class="c-head-actions"><slot name="action" /></div></header>
  <nav class="c-tabs" aria-label="Pipeline"><NuxtLink v-for="t in tabs" :key="t.to" :to="t.to" class="c-tab" :aria-current="on(t.to) ? 'page' : undefined">{{ t.label }}</NuxtLink></nav>
  <div v-if="$slots.default" class="c-bar"><slot /></div>
</template>
