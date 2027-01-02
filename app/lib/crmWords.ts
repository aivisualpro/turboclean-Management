import type { CrmInteraction } from '~/composables/useCrmDealerships'
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns'
import { INTERACTION_TYPE_MAP, OPEN_STAGES, WON_STAGE } from '~/constants/crm'

/** Plain wording shared by the CRM's daily screens. */
const first = (name?: string | null) => (name || '').trim().split(/\s+/)[0] || ''

/** "11:15 AM" for "11:15"; nothing for nothing. */
export function crmClock(time: string | null | undefined, short = false) {
  if (!time) return ''
  const d = new Date(`2000-01-01T${time}:00`)
  return Number.isNaN(d.getTime()) ? '' : format(d, short ? 'h:mm' : 'h:mm a')
}
/** "today", "tomorrow", "Thu, Jan 7" */
export function crmDay(date: string | null | undefined, now = new Date()) {
  if (!date) return ''
  const d = parseISO(date)
  const n = differenceInCalendarDays(d, now)
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n === -1) return 'yesterday'
  return format(d, d.getFullYear() === now.getFullYear() ? 'EEE, MMM d' : 'MMM d, yyyy')
}
export function crmLate(date: string | null | undefined, now = new Date()) {
  const n = date ? differenceInCalendarDays(now, parseISO(date)) : 0
  return n > 0 ? `${n} day${n === 1 ? '' : 's'} late` : ''
}
/** The n-th day from now that is not a weekend day. */
export function crmWorkday(n: number, from = new Date()) {
  let d = addDays(from, n)
  while (d.getDay() === 0 || d.getDay() === 6) d = addDays(d, 1)
  return d
}

/** "You talked with Alex Reed": what an activity was, as a sentence. */
export function crmSentence(type: string, who: { me: boolean, user?: string, contact?: string, dealer?: string, outcome?: string }) {
  const by = who.me ? 'You' : first(who.user) || 'Someone'
  const c = who.contact || ''
  const to = (fallback = who.dealer || 'the dealer') => c || fallback
  switch (type) {
    case 'phone_call': return `${by} called${c || who.dealer ? ` ${to()}` : ''}`
    case 'connected_call': return `${by} talked with ${to()}`
    case 'voicemail': return `${by} left ${to()} a voicemail`
    case 'text_message': return `${by} texted ${to()}`
    case 'email_sent': return `${by} emailed ${to()}`
    case 'email_reply': case 'positive_reply': case 'negative_reply': return `${c || who.dealer || 'The dealer'} replied`
    case 'walk_in': return `${by} visited${who.dealer ? ` ${who.dealer}` : ''}${c ? `, ${c}` : ''}`
    case 'conversation': return `${by} talked with ${to()}`
    case 'meeting_scheduled': return `${by} booked a meeting with ${to()}`
    case 'meeting_completed': return `${by} met with ${to()}`
    case 'proposal_sent': return `${by} sent a proposal to ${to()}`
    case 'research_completed': return `${by} did the research`
    case 'follow_up': return `${by} followed up with ${to()}`
    case 'referral': return `${by} got an introduction`
    case 'note': return `${who.me ? 'Your' : `${by}’s`} note`
    case 'contract_won': return 'Contract won'
    case 'contract_lost': return 'Contract lost'
    default: return INTERACTION_TYPE_MAP[type]?.label || type
  }
}
export const CRM_INBOUND = ['email_reply', 'positive_reply', 'negative_reply']
/** The words worth showing for an activity (an email's bookkeeping lines are left out). */
export function crmWordsOf(i: CrmInteraction) {
  const notes = (i.notes || '').trim()
  if (CRM_INBOUND.includes(i.type) && /^Subject: /.test(notes)) return notes.replace(/^Subject: .*\n(From: .*\n)?\n?/, '').trim()
  if (i.type === 'email_sent') { const m = notes.match(/^Subject: (.+)$/m); if (m) return m[1]!.trim() }
  const text = notes || (i.outcome || '').trim()
  return text
}

/** Kinds of next step: what the button says, and how the step reads when nobody writes their own. */
export const CRM_NEXT: { key: string, label: string, icon: string, text: (name: string) => string, /** Shown only once it is chosen. */ rare?: boolean }[] = [
  { key: 'call', label: 'Call', icon: 'Phone', text: n => `Call ${n}` },
  { key: 'visit', label: 'Visit', icon: 'Footprints', text: n => `Visit ${n}` },
  { key: 'email', label: 'Email', icon: 'Mail', text: n => `Email ${n}` },
  { key: 'meeting', label: 'Meeting', icon: 'CalendarCheck', text: n => `Meeting with ${n}` },
  { key: 'proposal', label: 'Proposal', icon: 'FileText', text: n => `Send ${n} the proposal`, rare: true },
  { key: 'research', label: 'Research', icon: 'Search', text: n => `Research ${n}`, rare: true },
  { key: 'follow_up', label: 'Other', icon: 'RefreshCw', text: n => `Follow up with ${n}` },
]
export const CRM_TASK_ICON: Record<string, string> = { call: 'Phone', visit: 'Footprints', email: 'Mail', meeting: 'CalendarCheck', proposal: 'FileText', research: 'Search', follow_up: 'RefreshCw', other: 'RefreshCw' }

/** The stage an activity leads to, or null when it changes nothing. An open deal only ever moves forward by itself. */
export function crmStageAfter(d: { stage: string, dealerId?: string | null, archivedAt?: string | null }, type: string, outcome = '', booked = false) {
  if (d.dealerId || d.archivedAt || d.stage === WON_STAGE) return null
  const target = booked && !['contract_won', 'contract_lost', 'proposal_sent'].includes(type) ? 'Meeting Scheduled'
    : type === 'walk_in' && ['Left materials', 'Manager unavailable'].includes(outcome) ? 'Outreach Active'
      : INTERACTION_TYPE_MAP[type]?.suggestStage
  if (!target || target === d.stage) return null
  const cur = OPEN_STAGES.indexOf(d.stage), to = OPEN_STAGES.indexOf(target)
  return cur !== -1 && to !== -1 && to <= cur ? null : target
}
