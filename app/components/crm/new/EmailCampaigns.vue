<script setup lang="ts">
import type { EmailCampaign, EmailStatsRow } from '~/composables/useCrmEmail'
import { pct } from '~/composables/useCrmEmail'
import { Loader2, Megaphone, Plus } from 'lucide-vue-next'
import { toast } from 'vue-sonner'
import { format, parseISO } from 'date-fns'

/** A campaign is a name for a group of emails, so their results can be read together. */
defineProps<{ canEdit: boolean }>()
const { campaigns, loadLibrary, saveCampaign, getStats } = useCrmEmail()
const stats = ref<EmailStatsRow[]>([])
const old = ref(false)
onMounted(async () => { await loadLibrary(true).catch(() => toast.error('The campaigns did not load')); try { stats.value = (await getStats({ groupBy: 'campaign' })).rows } catch { /* the names are still useful */ } })
const list = computed(() => campaigns.value.filter(c => old.value || !c.archivedAt))
const stat = (id: string) => stats.value.find(r => r.key?.id === id)
const STATUS: Record<string, { l: string, c: string }> = { planned: { l: 'Planned', c: '' }, active: { l: 'Running', c: 'is-good' }, paused: { l: 'Paused', c: 'is-warn' }, completed: { l: 'Finished', c: 'is-blue' } }
const when = (c: EmailCampaign) => [c.startDate, c.endDate].filter(Boolean).map(d => format(parseISO(d!), 'MMM d, yyyy')).join(' to ')
const open = ref(false)
const editing = ref<EmailCampaign | null>(null)
const form = ref({ name: '', description: '', status: 'active', startDate: '', endDate: '' })
const error = ref('')
const saving = ref(false)
function edit(c: EmailCampaign | null) { editing.value = c; error.value = ''; form.value = c ? { name: c.name, description: c.description || '', status: c.status, startDate: c.startDate || '', endDate: c.endDate || '' } : { name: '', description: '', status: 'active', startDate: format(new Date(), 'yyyy-MM-dd'), endDate: '' }; open.value = true }
async function save() {
  if (!form.value.name.trim()) { error.value = 'Give it a name'; return }
  saving.value = true; error.value = ''
  try { await saveCampaign(editing.value?.id || null, form.value); toast.success('Campaign saved'); open.value = false } catch (e: any) { error.value = e?.data?.statusMessage || 'Could not save. Try again.' } finally { saving.value = false }
}
async function archive() { const c = editing.value!; try { await saveCampaign(c.id, { archived: !c.archivedAt }); open.value = false } catch { error.value = 'Could not change it. Try again.' } }
</script>

<template>
  <div class="c-stack">
    <div class="flex flex-wrap items-center justify-between gap-3"><p class="c-mid">Group emails under one name, like “Connecticut, January”, to see how they did together.</p><button v-if="canEdit" type="button" class="c-btn is-line" @click="edit(null)"><Plus class="size-[18px]" />New campaign</button></div>
    <div v-if="!list.length" class="c-card c-empty"><Megaphone class="size-8" :stroke-width="1.5" /><h2 class="c-h2">No campaigns yet</h2><p>You pick the campaign while writing an email.</p></div>
    <div v-else class="c-card c-tablewrap"><table class="c-table table-plain is-cards">
      <thead><tr><th>Campaign</th><th>State</th><th class="is-num">Dealers</th><th class="is-num">Emails</th><th class="is-num">Answers</th><th class="is-num">Meetings</th><th class="is-num">Won</th><th /></tr></thead>
      <tbody><tr v-for="c in list" :key="c.id"><td class="is-name">{{ c.name }}<small>{{ [when(c), c.description].filter(Boolean).join('. ') }}</small></td><td data-l="State"><span class="c-tag" :class="STATUS[c.status]?.c">{{ c.archivedAt ? 'Put away' : STATUS[c.status]?.l }}</span></td>
        <td class="is-num" data-l="Dealers">{{ stat(c.id)?.dealershipsReached || 0 }}</td><td class="is-num" data-l="Emails">{{ stat(c.id)?.sent || 0 }}</td><td class="is-num" data-l="Answers">{{ stat(c.id)?.replied || 0 }}<small v-if="stat(c.id)?.sent">{{ pct(stat(c.id)!.replied, stat(c.id)!.sent) }}%, {{ stat(c.id)!.positive }} good</small></td><td class="is-num" data-l="Meetings">{{ stat(c.id)?.meeting || 0 }}</td><td class="is-num" data-l="Won">{{ stat(c.id)?.won || 0 }}</td>
        <td class="is-end"><button v-if="canEdit" type="button" class="c-link" :aria-label="`Edit ${c.name}`" @click="edit(c)">Edit</button></td></tr></tbody>
    </table></div>
    <button v-if="campaigns.some(c => c.archivedAt)" type="button" class="c-link" @click="old = !old">{{ old ? 'Hide the ones put away' : 'Show the ones put away' }}</button>
    <Dialog v-model:open="open"><DialogContent class="sm:max-w-lg">
      <DialogHeader><DialogTitle class="!text-[22px]">{{ editing ? 'Edit campaign' : 'New campaign' }}</DialogTitle><DialogDescription class="!text-base">A name for a group of emails</DialogDescription></DialogHeader>
      <form class="grid gap-4" @submit.prevent="save">
        <label><span class="c-label">Name</span><input v-model="form.name" class="c-input" placeholder="Connecticut, January"></label>
        <label><span class="c-label">What is it about? (optional)</span><input v-model="form.description" class="c-input"></label>
        <div><span class="c-label">State</span><div class="c-chips"><button v-for="(s, k) in STATUS" :key="k" type="button" class="c-chip" :aria-pressed="form.status === k" @click="form.status = String(k)">{{ s.l }}</button></div></div>
        <div class="grid grid-cols-2 gap-3"><label><span class="c-label">Starts</span><input v-model="form.startDate" type="date" class="c-input"></label><label><span class="c-label">Ends (optional)</span><input v-model="form.endDate" type="date" class="c-input"></label></div>
        <p v-if="error" class="c-err" role="alert">{{ error }}</p>
        <div class="flex flex-wrap justify-end gap-2"><button v-if="editing" type="button" class="c-btn is-line mr-auto" @click="archive">{{ editing.archivedAt ? 'Bring back' : 'Put away' }}</button><button type="button" class="c-btn is-line" @click="open = false">Cancel</button><button type="submit" class="c-btn is-pri" :disabled="saving"><Loader2 v-if="saving" class="size-5 animate-spin" />Save</button></div>
      </form>
    </DialogContent></Dialog>
  </div>
</template>
