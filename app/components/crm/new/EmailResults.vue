<script setup lang="ts">
import type { EmailStats, EmailStatsRow } from '~/composables/useCrmEmail'
import { pct } from '~/composables/useCrmEmail'
import { Download, Loader2, MailCheck } from 'lucide-vue-next'
import { format, subDays } from 'date-fns'
import { EMAIL_FUNNEL } from '~/constants/crm'

/** What the emails led to. Answers, meetings and wins count; "opened" is only a hint. */
const { getStats } = useCrmEmail()
const route = useRoute()
const view = ref<'results' | 'tests'>(route.query.tab === 'experiments' ? 'tests' : 'results')
const range = ref('90')
const by = ref<'template' | 'campaign' | 'user' | 'followUp'>('template')
const total = ref<EmailStats | null>(null)
const parts = ref<EmailStats | null>(null)
const loading = ref(false)
const failed = ref(false)
async function load() {
  loading.value = true; failed.value = false
  const from = range.value === 'all' ? undefined : format(subDays(new Date(), Number(range.value)), 'yyyy-MM-dd')
  try { const [t, b] = await Promise.all([getStats({ groupBy: 'none', from }), getStats({ groupBy: by.value, from })]); total.value = t; parts.value = b } catch { failed.value = true } finally { loading.value = false }
}
watch([range, by], load, { immediate: true })
const row = computed<EmailStatsRow | null>(() => total.value?.rows[0] || null)
const n = (v: number | null) => v === null ? 'none yet' : `${v}%`
const steps = computed(() => { const r = row.value; if (!r) return []; const v: any = { replied: r.replied, conversation: r.conversation, meeting: r.meeting, proposal: r.proposal, won: r.won }; return [{ l: 'Sent', v: r.sent }, ...EMAIL_FUNNEL.map(f => ({ l: f.key === 'replied' ? 'Answered' : f.label, v: v[f.key] ?? 0 }))] })
function label(r: EmailStatsRow) {
  const k = r.key || {}
  if (by.value === 'template') return k.id ? `${k.name || 'Template'}, v${k.version}` : 'No template'
  if (by.value === 'campaign') return k.id ? k.name || 'Campaign' : 'No campaign'
  if (by.value === 'user') return k.name || 'Unknown sender'
  return k.id === '0' ? 'First email' : k.id === '3+' ? 'Follow-up 3 and later' : `Follow-up ${k.id}`
}
const rows = computed(() => [...(parts.value?.rows || [])].sort((a, b) => (b.replied / (b.sent || 1)) - (a.replied / (a.sent || 1)) || b.sent - a.sent))
function exportCsv() {
  const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const head = ['Group', 'Sent', 'First emails', 'Follow-ups', 'Delivered', 'Bounced', 'Replies', 'Reply rate %', 'Positive', 'Negative', 'Conversations', 'Meetings', 'Opportunities', 'Proposals', 'Won', 'Opened (reported)', 'Clicked (reported)']
  const lines = rows.value.map(r => [label(r), r.sent, r.firstEmails, r.followUps, r.delivered, r.bounced, r.replied, pct(r.replied, r.sent), r.positive, r.negative, r.conversation, r.meeting, r.opportunity, r.proposal, r.won, r.opened, r.clicked].map(esc).join(','))
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' })), download: `email_performance_${by.value}_${format(new Date(), 'yyyy-MM-dd')}.csv` })
  a.click(); URL.revokeObjectURL(a.href)
}
const BY = [{ k: 'template', l: 'Template' }, { k: 'campaign', l: 'Campaign' }, { k: 'user', l: 'Sender' }, { k: 'followUp', l: 'First or follow-up' }] as const
</script>

<template>
  <div class="c-stack">
    <div class="c-bar !mb-0">
      <div class="c-pick"><button type="button" :aria-pressed="view === 'results'" @click="view = 'results'">What emails led to</button><button type="button" :aria-pressed="view === 'tests'" @click="view = 'tests'">Which version works best</button></div>
      <template v-if="view === 'results'"><select v-model="range" class="c-select ml-auto" aria-label="Period"><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 12 months</option><option value="all">All time</option></select><Loader2 v-if="loading" class="size-5 animate-spin" /></template>
    </div>
    <div v-if="view === 'tests'" class="c-soft"><CrmEmailExperimentsTab /></div>
    <div v-else-if="failed" class="c-card c-empty" role="alert"><h2 class="c-h2">The results did not load</h2><button type="button" class="c-btn is-line" @click="load">Try again</button></div>
    <div v-else-if="!row && !loading" class="c-card c-empty"><MailCheck class="size-8" :stroke-width="1.5" /><h2 class="c-h2">No emails in this period</h2><p>Pick a longer one, or send the first email.</p></div>
    <template v-else-if="row">
      <section class="c-card c-pad">
        <h2 class="c-h2">{{ row.replied ? `${row.replied} of ${row.sent} emails got an answer` : `${row.sent} emails sent, no answers yet` }}</h2>
        <p class="c-mid mb-5">{{ row.dealershipsReached }} dealer{{ row.dealershipsReached === 1 ? '' : 's' }} reached with {{ row.firstEmails }} first email{{ row.firstEmails === 1 ? '' : 's' }} and {{ row.followUps }} follow-up{{ row.followUps === 1 ? '' : 's' }}. {{ row.positive }} good answer{{ row.positive === 1 ? '' : 's' }}, {{ row.negative }} said no.</p>
        <ul class="c-hbars is-pct"><li v-for="(s, i) in steps" :key="s.l" :class="!i && 'is-top'"><span>{{ s.l }}</span><span class="is-track"><i :style="{ width: `${row.sent ? Math.max(s.v ? 2 : 0, s.v / row.sent * 100) : 0}%` }" /></span><span class="is-val">{{ s.v }} <small v-if="i">{{ n(pct(s.v, row.sent)) }}</small></span></li></ul>
        <p class="c-mute mt-5">A meeting or a win counts for the last answered email to that dealer in the {{ total?.attributionDays }} days before it. A later step counts the earlier ones too.</p>
      </section>
      <div class="c-nums"><div class="c-card"><b>{{ n(pct(row.delivered, row.sent)) }}</b><span>arrived</span></div><div class="c-card"><b :class="(pct(row.bounced, row.sent) || 0) > 5 && 'c-err !text-[30px] !leading-[38px]'">{{ n(pct(row.bounced, row.sent)) }}</b><span>came back</span><small>Keep this under 2 to 5%</small></div><div v-if="row.complained" class="c-card"><b>{{ row.complained }}</b><span>marked as spam</span></div><div class="c-card"><b>{{ n(pct(row.opened, row.sent)) }}</b><span>opened, {{ n(pct(row.clicked, row.sent)) }} pressed a link</span><small>Only a hint. Mail apps report it wrongly.</small></div></div>
      <section class="c-card">
        <div class="c-cardhead"><h2 class="c-h2">Compare by</h2><div class="flex flex-wrap gap-2 min-w-0 max-w-full"><div class="c-pick"><button v-for="b in BY" :key="b.k" type="button" :aria-pressed="by === b.k" @click="by = b.k">{{ b.l }}</button></div><button type="button" class="c-btn is-line" :disabled="!rows.length" @click="exportCsv"><Download class="size-[18px]" />Export</button></div></div>
        <div class="c-tablewrap"><table class="c-table table-plain is-cards"><thead><tr><th>{{ BY.find(b => b.k === by)?.l }}</th><th class="is-num">Sent</th><th class="is-num">Answers</th><th class="is-num">Good</th><th class="is-num">Talks</th><th class="is-num">Meetings</th><th class="is-num">Proposals</th><th class="is-num">Won</th><th class="is-num">Came back</th></tr></thead>
          <tbody><tr v-for="r in rows" :key="JSON.stringify(r.key)"><td class="is-name">{{ label(r) }}</td><td class="is-num" data-l="Sent">{{ r.sent }}</td><td class="is-num" data-l="Answers"><b class="font-semibold">{{ n(pct(r.replied, r.sent)) }}</b><small>{{ r.replied }} of {{ r.sent }}</small></td><td class="is-num" data-l="Good">{{ r.positive }}</td><td class="is-num" data-l="Talks">{{ r.conversation }}</td><td class="is-num" data-l="Meetings">{{ r.meeting }}</td><td class="is-num" data-l="Proposals">{{ r.proposal }}</td><td class="is-num" data-l="Won">{{ r.won }}</td><td class="is-num" data-l="Came back">{{ r.bounced }}</td></tr></tbody></table></div>
      </section>
    </template>
  </div>
</template>
