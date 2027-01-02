<script setup lang="ts">
/** Whose numbers: everyone, mine, or one person. */
const props = defineProps<{ label?: string, everyone?: string, noMine?: boolean, withInactive?: boolean, first?: 'mine' }>()
const model = defineModel<string>({ required: true })
const { user: me } = useAuth()
const all = useState<{ id: string, name: string, off: boolean }[]>('crm-people', () => [])
onMounted(async () => {
  if (all.value.length) return
  try { const res = await $fetch<any[]>('/api/users'); all.value = (res || []).map(u => ({ id: u.id, name: u.name || u.email, off: u.status === 'Inactive' })).sort((a, b) => a.name.localeCompare(b.name)) } catch { /* only Everyone and Mine are left */ }
})
const mine = computed(() => (me.value as any)?.id)
const people = computed(() => all.value.filter(u => (props.withInactive || !u.off) && (props.noMine || u.id !== mine.value)))
</script>

<template>
  <select v-model="model" class="c-select" :aria-label="label || 'Whose numbers'">
    <option v-if="first === 'mine' && !noMine" value="mine">Mine</option>
    <option value="all">{{ everyone || 'Everyone' }}</option>
    <option v-if="first !== 'mine' && !noMine" value="mine">Mine</option>
    <option v-for="u in people" :key="u.id" :value="u.id">{{ u.name }}</option>
  </select>
</template>
