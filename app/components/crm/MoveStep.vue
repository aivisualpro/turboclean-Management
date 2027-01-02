<script setup lang="ts">
import { format } from 'date-fns'
import { localDay } from '~/composables/useCrmDealerships'
import { crmWorkday } from '~/lib/crmWords'

/** "Do this later": pick another day (and time) for a planned step. The button that opens it goes in the slot. */
const props = withDefaults(defineProps<{ date?: string | null, time?: string | null, noTime?: boolean, busy?: boolean, align?: 'start' | 'end' }>(), { align: 'start' })
const emit = defineEmits<{ move: [v: { date: string, time: string | null }] }>()
const open = ref(false)
const day = ref('')
const at = ref('')
const days = computed(() => {
  const list = [{ d: new Date(), l: 'Today' }, { d: new Date(Date.now() + 86_400_000), l: 'Tomorrow' }, { d: crmWorkday(2), l: '' }, { d: crmWorkday(3), l: '' }, { d: crmWorkday(7), l: '1 week' }, { d: crmWorkday(30), l: '1 month' }]
  return list.slice(props.noTime ? 1 : 0).map(x => ({ value: localDay(x.d), label: x.l || format(x.d, 'EEE d') })).filter((x, i, a) => a.findIndex(y => y.value === x.value) === i)
})
watch(open, (o) => { if (o) { day.value = ''; at.value = props.time || '' } })
function save() { if (!day.value) return; emit('move', { date: day.value, time: at.value || null }); open.value = false }
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child><slot /></PopoverTrigger>
    <PopoverContent :align="align" class="c-pop w-[min(360px,calc(100vw-32px))] !p-4">
      <form class="flex flex-col gap-3" @submit.prevent="save">
        <p class="c-h3">Move it to</p>
        <div class="c-chips"><button v-for="d in days" :key="d.value" type="button" class="c-chip" :aria-pressed="day === d.value" @click="day = d.value">{{ d.label }}</button></div>
        <div class="grid gap-3" :class="!noTime && 'grid-cols-2'">
          <label><span class="c-label">Day</span><input v-model="day" type="date" class="c-input" :min="localDay()"></label>
          <label v-if="!noTime"><span class="c-label">Time (optional)</span><input v-model="at" type="time" class="c-input"></label>
        </div>
        <button type="submit" class="c-btn is-pri" :disabled="!day || busy">{{ day ? `Move to ${format(new Date(`${day}T12:00:00`), 'EEE, MMM d')}` : 'Pick a day' }}</button>
      </form>
    </PopoverContent>
  </Popover>
</template>
