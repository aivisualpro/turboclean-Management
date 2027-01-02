import type { CrmContact, CrmDealership } from '~/composables/useCrmDealerships'
import type { CrmEmail, EmailPreview } from '~/composables/useCrmEmail'
import { toast } from 'vue-sonner'
import { format } from 'date-fns'
import { EMAIL_MERGE_FIELDS } from '~/constants/crm'

export interface EmailComposerProps {
  dealership: CrmDealership | null
  contacts: CrmContact[]
  /** All CRM emails for this dealership (used to suggest follow-ups). */
  emails: CrmEmail[]
  followUpOf?: string | null
  contactId?: string | null
  /** Open on the inventory-audit email as a new conversation (from the audit screens). */
  auditEmail?: boolean
}
export interface EmailComposerEmit { (e: 'sent', email: CrmEmail): void, (e: 'crawl'): void }

/**
 * Everything the email composer knows and does, without its looks: who it is for, which template, version and
 * subject line, the preview the server renders, the checks and the send. Used by both CRM views
 * (EmailComposer.vue and new/EmailCompose.vue), so an email is always built and sent the same way.
 */
export function useEmailComposer(isOpen: Ref<boolean>, props: EmailComposerProps, emit: EmailComposerEmit) {
  const { templates, campaigns, config, loadLibrary, sendEmail, previewEmail } = useCrmEmail()

  const OTHER = '__other'
  const NONE = '__none'
  const blank = () => ({ contactId: NONE as string, to: '', templateId: NONE, templateVersion: 0, subjectVariant: NONE, campaignId: NONE, followUpOf: NONE, subject: '', body: '' })
  const form = ref(blank())
  /** A plain-text email reworded for this one dealership ('' = the template's own words). Only the new view offers it. */
  const words = ref('')
  /** The subject was typed over — it is sent as typed and no longer credited to a tracked subject line. */
  const subjectEdited = ref(false)
  const showVariants = ref(false)
  const device = ref<'desktop' | 'mobile'>('desktop')
  const sending = ref(false)
  const sendError = ref('')
  /** "Already sent to this address recently" — asked here, inside the window (a toast behind an open window cannot be clicked). */
  const duplicate = ref('')
  /** Templates have been fetched for this opening (so "no templates" is a fact, not a loading state). */
  const libraryLoaded = ref(false)
  const errors = ref<Record<string, string>>({})
  /** True while the composer fills itself in on open (the watchers below stay quiet). */
  let booting = false

  const emailable = computed(() => props.contacts.filter(c => c.email))
  const contact = computed(() => props.contacts.find(c => c.id === form.value.contactId) || null)
  const toEmail = computed(() => form.value.contactId === OTHER ? form.value.to.trim().toLowerCase() : (contact.value?.email || '').toLowerCase())

  /** Sequences (first email + follow-ups), newest first. */
  const threads = computed(() => {
    const map = new Map<string, CrmEmail[]>()
    for (const e of props.emails.filter(x => x.direction === 'outbound' && x.status !== 'failed')) {
      const k = e.threadId || e.id
      map.set(k, [...(map.get(k) || []), e])
    }
    return [...map.entries()].map(([id, list]) => {
      const sorted = [...list].sort((a, b) => a.sentAt.localeCompare(b.sentAt))
      return { id, first: sorted[0]!, last: sorted.at(-1)!, count: sorted.length, replied: sorted.some(x => x.repliedAt), to: sorted[0]!.toEmail }
    }).sort((a, b) => b.last.sentAt.localeCompare(a.last.sentAt))
  })
  const thread = computed(() => threads.value.find(t => t.id === form.value.followUpOf) || null)
  const followUpNumber = computed(() => thread.value ? thread.value.count : 0)
  const reSubject = (s: string) => /^re:/i.test(s) ? s : `Re: ${s}`

  function suggestThread() {
    const t = threads.value.find(x => x.to === toEmail.value && !x.replied)
    form.value.followUpOf = t ? t.id : NONE
  }

  // ─── Template, version, subject line ───
  const usable = (t: { versions: { status: string }[] }) => t.versions.some(v => v.status === 'active')
  const activeTemplates = computed(() => templates.value.filter(t => !t.archivedAt && usable(t)))
  const template = computed(() => templates.value.find(t => t.id === form.value.templateId) || null)
  const version = computed(() => template.value?.versions.find(v => v.version === form.value.templateVersion) || null)
  const subjectLine = computed(() => template.value?.subjects.find(s => s.key === form.value.subjectVariant) || null)
  const activeVersions = computed(() => template.value?.versions.filter(v => v.status === 'active') || [])
  const activeSubjects = computed(() => template.value?.subjects.filter(s => s.status === 'active') || [])
  const used = (kind: 'versions' | 'subjects', k: string | number) => template.value?.usage?.[kind]?.[String(k)] || 0
  const subjectIsCustom = computed(() => !!template.value && (!subjectLine.value || subjectLine.value.text !== form.value.subject.trim()))
  /** The inventory-audit email — what a first email to a dealership is. */
  const auditTemplate = computed(() => activeTemplates.value.find(t => /missing photos/i.test(t.name)) || activeTemplates.value.find(t => t.category === 'First touch' && t.versions.some(v => v.status === 'active' && v.format === 'html')) || null)
  const followUpTemplate = computed(() => activeTemplates.value.find(t => t.category === 'Follow-up') || null)
  /** The message is the template, as designed. */
  const designed = computed(() => !!version.value)

  function applyVersion(vn: number) {
    words.value = ''
    form.value.templateVersion = vn
  }
  function applySubject(key: string) {
    form.value.subjectVariant = key
    const s = template.value?.subjects.find(x => x.key === key)
    if (s && !thread.value) { form.value.subject = s.text; subjectEdited.value = false }
  }
  function applyTemplate(id: string) {
    form.value.templateId = id
    const t = templates.value.find(x => x.id === id)
    if (!t) return
    errors.value = { ...errors.value, template: '' }
    // Balanced rotation: the active version / subject line with the fewest sends.
    const v = [...t.versions.filter(x => x.status === 'active')].sort((a, b) => (t.usage.versions[a.version] || 0) - (t.usage.versions[b.version] || 0) || b.version - a.version)[0] || t.versions.at(-1)
    const s = [...t.subjects.filter(x => x.status === 'active')].sort((a, b) => (t.usage.subjects[a.key] || 0) - (t.usage.subjects[b.key] || 0))[0]
    if (v) applyVersion(v.version)
    if (s) applySubject(s.key)
  }
  function resetSubject() {
    subjectEdited.value = false
    form.value.subject = thread.value ? reSubject(thread.value.first.subject) : (subjectLine.value?.text || '')
  }

  // ─── The email, rendered by the server exactly like the send ───
  const preview = ref<EmailPreview | null>(null)
  const previewing = ref(false)
  const previewError = ref('')
  /** The raw subject the current preview was rendered from (so a stale one is never shown as the subject). */
  const previewedSubject = ref<string | null>(null)
  function payload() {
    const t = !!template.value
    return {
      contactId: form.value.contactId === OTHER || form.value.contactId === NONE ? null : form.value.contactId,
      to: toEmail.value,
      subject: form.value.subject,
      // The body is never typed here: designed HTML is sent as it is, a text template with its own wording.
      body: version.value?.format === 'html' ? '' : (words.value.trim() ? words.value : version.value?.body || ''),
      templateId: t ? form.value.templateId : null,
      templateVersion: t ? form.value.templateVersion : null,
      subjectVariant: !t || subjectIsCustom.value ? null : form.value.subjectVariant,
      campaignId: form.value.campaignId === NONE ? null : form.value.campaignId,
      followUpOf: form.value.followUpOf === NONE ? null : form.value.followUpOf,
    }
  }
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  async function loadPreview() {
    if (!props.dealership || !isOpen.value) return
    const n = ++seq
    const raw = form.value.subject
    previewing.value = true
    try {
      const p = await previewEmail(props.dealership.id, payload())
      if (n !== seq) return
      preview.value = p; previewedSubject.value = raw; previewError.value = ''
    } catch (e: any) {
      if (n === seq) previewError.value = e?.data?.statusMessage || 'The email could not be loaded — check the connection and try again.'
    } finally { if (n === seq) previewing.value = false }
  }
  const previewKey = computed(() => JSON.stringify([form.value.contactId, toEmail.value, form.value.templateId, form.value.templateVersion, form.value.subject, form.value.followUpOf, words.value]))
  watch(previewKey, () => {
    if (booting || !isOpen.value) return
    if (timer) clearTimeout(timer)
    // Typing waits for a pause; a choice (template, contact) refreshes right away.
    timer = setTimeout(loadPreview, subjectEdited.value || words.value ? 450 : 40)
  })
  onBeforeUnmount(() => { if (timer) clearTimeout(timer) })

  /** The subject the dealer will read: template fields filled in with this dealership's numbers. */
  const hasFields = (s: string) => /\{\{\s*\w+/.test(s)
  const subjectResolved = computed(() => {
    if (subjectEdited.value || !hasFields(form.value.subject)) return form.value.subject
    return preview.value && previewedSubject.value === form.value.subject ? preview.value.subject : ''
  })
  const subjectShown = computed({
    get: () => subjectResolved.value,
    set: (v: string) => { form.value.subject = v; subjectEdited.value = true },
  })
  const subjectFilling = computed(() => !subjectEdited.value && hasFields(form.value.subject) && !subjectResolved.value && !previewError.value)
  const previewHtml = computed(() => {
    const p = preview.value
    if (!p?.html || !template.value) return ''
    return p.format === 'html' ? p.html : `<div style="padding:24px 24px 10px">${p.html}</div>`
  })
  const fromLine = computed(() => preview.value?.from || { name: config.value?.fromBrand || 'ZRZ OPS', email: config.value?.fromEmail || '' })
  const toLine = computed(() => ({ name: form.value.contactId === OTHER ? '' : (contact.value?.fullName || ''), email: toEmail.value }))
  const fieldLabel = (k: string) => EMAIL_MERGE_FIELDS.find(f => f.key === k)?.label || k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  const auditDate = computed(() => preview.value?.auditDate ? format(new Date(preview.value.auditDate), 'MMM d, yyyy') : '')
  const auditAgeDays = computed(() => preview.value?.auditDate ? Math.floor((Date.now() - new Date(preview.value.auditDate).getTime()) / 86_400_000) : null)
  /** The template is built from the inventory audit (numbers, evidence, report link). */
  const needsAudit = computed(() => designed.value && /\{\{\s*(audit|used|new[A-Z]|total|missingPhoto|inventory|placeholder|noImage|stock|prev|trend|report)/.test(`${version.value?.html || ''} ${version.value?.body || ''} ${form.value.subject}`))
  const noAudit = computed(() => needsAudit.value && !!preview.value && !preview.value.auditDate)
  const repliesTo = computed(() => config.value?.replyTracking === 'reply-address' ? 'Replies come back into the CRM.' : preview.value?.replyTo ? `Replies go to ${preview.value.replyTo}.` : '')
  const pdfUrl = computed(() => props.dealership && template.value && designed.value
    ? `/api/crm/dealerships/${props.dealership.id}/emails/pdf?templateId=${encodeURIComponent(template.value.id)}${contact.value ? `&contactId=${encodeURIComponent(contact.value.id)}` : ''}&download=1`
    : '')

  /** Fills the email in for this dealership: who it is for, which email, which subject. */
  async function start() {
    booting = true
    errors.value = {}; sendError.value = ''; duplicate.value = ''; previewError.value = ''
    preview.value = null; previewedSubject.value = null
    subjectEdited.value = false; showVariants.value = false; words.value = ''
    libraryLoaded.value = false
    try { await loadLibrary(true); libraryLoaded.value = true } catch { toast.error('Could not load the email templates', { description: 'Close this window and open it again.' }) }
    const primary = props.contacts.find(c => c.isActive && c.isPrimary && c.email) || emailable.value.find(c => c.isActive)
    form.value = { ...blank(), contactId: props.contactId || primary?.id || (emailable.value[0]?.id ?? OTHER) }
    if (props.followUpOf && !props.auditEmail) {
      const t = threads.value.find(x => x.id === props.followUpOf || x.first.id === props.followUpOf || x.last.id === props.followUpOf)
      if (t) {
        form.value.followUpOf = t.id
        const c = props.contacts.find(x => x.email?.toLowerCase() === t.to)
        if (c) form.value.contactId = c.id
        else { form.value.contactId = OTHER; form.value.to = t.to }
      }
    } else if (!props.auditEmail) suggestThread()
    // What the email starts as: the audit email for a first contact, the follow-up template inside a sequence.
    const t = thread.value
    if (t) {
      form.value.subject = reSubject(t.first.subject)
      form.value.campaignId = t.first.campaignId || NONE
    }
    const first = (t ? followUpTemplate.value : null) || auditTemplate.value || activeTemplates.value[0] || null
    if (first) applyTemplate(first.id)
    await nextTick()
    booting = false
    loadPreview()
  }
  watch(isOpen, (o) => { if (o) start(); else if (timer) clearTimeout(timer) })
  watch(() => form.value.contactId, () => { if (!booting && !props.followUpOf && !props.auditEmail) suggestThread() })
  watch(() => form.value.followUpOf, () => {
    if (booting) return
    const t = thread.value
    if (t && form.value.campaignId === NONE && t.first.campaignId) form.value.campaignId = t.first.campaignId
    if (subjectEdited.value) return
    form.value.subject = t ? reSubject(t.first.subject) : (subjectLine.value?.text || '')
  })

  const bounced = computed(() => contact.value && (contact.value as any).emailBouncedAt)
  // A complaint disappears as soon as the field it is about is fixed.
  watch(() => form.value.subject, (v) => { if (errors.value.subject && v.trim()) errors.value = { ...errors.value, subject: '' } })
  watch(toEmail, () => { if (errors.value.to) errors.value = { ...errors.value, to: '' } })
  // The "already sent" question belongs to one recipient + email: it goes away when either changes.
  watch([toEmail, () => form.value.templateId, () => form.value.followUpOf], () => { duplicate.value = '' })

  function validate() {
    const e: Record<string, string> = {}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail.value)) e.to = 'Choose a contact with an email, or enter a valid address'
    if (!form.value.subject.trim()) e.subject = 'The subject line is empty'
    if (!template.value) e.template = 'Choose the email to send'
    errors.value = e
    return !Object.values(e).some(Boolean)
  }
  const blocked = computed(() => sending.value || !!(config.value && !config.value.canSend) || noAudit.value || (libraryLoaded.value && !activeTemplates.value.length))
  async function submit(allowDuplicate = false) {
    if (!props.dealership || noAudit.value || !validate()) return
    sending.value = true
    sendError.value = ''
    duplicate.value = ''
    try {
      const email = await sendEmail(props.dealership.id, { ...payload(), ...(allowDuplicate ? { allowDuplicate: true } : {}) } as any)
      toast.success('Email sent', { description: `${email.subject} → ${email.toEmail}` })
      emit('sent', email)
      isOpen.value = false
    } catch (err: any) {
      // Duplicate guard: same template / subject to this address recently — ask before sending again.
      if (err?.statusCode === 409 && err?.data?.data?.duplicateEmail) duplicate.value = err.data.statusMessage || 'This email was already sent to this address recently. Send again anyway?'
      else {
        // Stays on screen until the next try: a toast is gone before a long reason can be read.
        sendError.value = err?.data?.statusMessage || err?.message || 'Email not sent'
        toast.error('Email not sent')
      }
    } finally { sending.value = false }
  }
  function goCrawl() { isOpen.value = false; emit('crawl') }
  return {
    templates, campaigns, config, OTHER, NONE, form, words, subjectEdited, showVariants, device, sending, sendError, duplicate, libraryLoaded, errors, emailable, contact, toEmail, threads, thread, followUpNumber, reSubject, suggestThread, usable, activeTemplates, template, version, subjectLine, activeVersions, activeSubjects, used, subjectIsCustom, auditTemplate, followUpTemplate, designed, applyVersion, applySubject, applyTemplate, resetSubject, preview, previewing, previewError, previewedSubject, payload, loadPreview, previewKey, hasFields, subjectResolved, subjectShown, subjectFilling, previewHtml, fromLine, toLine, fieldLabel, auditDate, auditAgeDays, needsAudit, noAudit, repliesTo, pdfUrl, start, bounced, validate, blocked, submit, goCrawl,
  }
}
