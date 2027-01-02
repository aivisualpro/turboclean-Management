<script setup lang="ts">
/** The heading every report shares: one title, the four reports, and the filters of the one that is open. */
defineProps<{ lead?: string }>()
const route = useRoute()
const { isMenuVisible } = usePermissions()
const TABS = [
  { label: 'Overview', to: '/crm/new/dashboard', title: 'CRM Dashboard' },
  { label: 'What works', to: '/crm/new/analytics', title: 'Analytics' },
  { label: 'Time', to: '/crm/new/time', title: 'Time & ROI' },
  { label: 'Email results', to: '/crm/new/analytics?tab=email', title: 'Email' },
]
const tabs = computed(() => TABS.filter(t => isMenuVisible(t.title)))
const on = (to: string) => { const [p, q] = to.split('?'); return route.path === p && (q ? route.query.tab === 'email' : route.query.tab !== 'email') }
</script>

<template>
  <header class="c-head"><div><h1 class="c-h1">Reports</h1><p v-if="lead" class="c-mid">{{ lead }}</p></div><div v-if="$slots.action" class="c-head-actions"><slot name="action" /></div></header>
  <nav class="c-tabs" aria-label="Reports"><NuxtLink v-for="t in tabs" :key="t.to" :to="t.to" class="c-tab" :aria-current="on(t.to) ? 'page' : undefined">{{ t.label }}</NuxtLink></nav>
  <div v-if="$slots.default" class="c-bar"><slot /></div>
</template>
