<script setup lang="ts">
import type { CrmContact, CrmDealership } from '~/composables/useCrmDealerships'
import type { CrmEmail } from '~/composables/useCrmEmail'
import { Loader2, Send, Mail, Reply, AlertTriangle, FileText, Megaphone, Info, FlaskConical, Shuffle, ChevronDown, FileDown, RotateCcw, ScanSearch, Sparkles } from 'lucide-vue-next'
import { format } from 'date-fns'

/**
 * Send an email from the dealership record. The email IS the template: pick one and the subject
 * line and the whole message are filled in from this dealership's latest inventory audit — there is
 * nothing to write and no message box. What is shown is exactly what goes out (rendered by the
 * server, like the send). Wording is changed where it belongs: in the template (Email → Templates).
 *
 * Sent through Resend; delivery, bounces, opens / clicks and replies flow back automatically. With a
 * template, the body version and subject line rotate (fewest sends first) so experiments stay balanced.
 */
const isOpen = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  dealership: CrmDealership | null
  contacts: CrmContact[]
  /** All CRM emails for this dealership (used to suggest follow-ups). */
  emails: CrmEmail[]
  followUpOf?: string | null
  contactId?: string | null
  /** Open on the inventory-audit email as a new conversation (from the audit screens). */
  auditEmail?: boolean
}>()
const emit = defineEmits<{ sent: [e: CrmEmail], crawl: [] }>()
const {
  NONE, OTHER, activeSubjects, activeTemplates, activeVersions, applySubject, applyTemplate, applyVersion, auditAgeDays, auditDate, blocked, bounced, campaigns, config, contact, designed, device, duplicate, emailable, errors, fieldLabel, followUpNumber, form, fromLine, goCrawl, libraryLoaded, loadPreview, noAudit, pdfUrl, preview, previewError, previewHtml, previewing, repliesTo, resetSubject, sendError, sending, showVariants, subjectEdited, subjectFilling, subjectIsCustom, subjectLine, subjectResolved, subjectShown, submit, template, templates, thread, threads, toLine, used, version,
} = useEmailComposer(isOpen, props, emit)
</script>

<template>
  <Sheet v-model:open="isOpen">
    <SheetContent side="right" class="w-full sm:max-w-3xl p-0 flex flex-col gap-0">
      <SheetHeader class="px-6 pt-6 pb-4 border-b">
        <div class="flex items-start gap-3">
          <div class="size-10 rounded-xl bg-sky-500/10 flex items-center justify-center shrink-0"><component :is="thread ? Reply : Mail" class="size-5 text-sky-600 dark:text-sky-400" /></div>
          <div class="min-w-0">
            <SheetTitle class="text-base">{{ thread ? `Follow-up #${followUpNumber}` : 'New email' }}</SheetTitle>
            <SheetDescription class="text-xs">{{ dealership?.name }}<template v-if="config?.fromEmail"> · from {{ config.fromEmail }}</template> — delivery and replies are tracked automatically.</SheetDescription>
          </div>
        </div>
      </SheetHeader>

      <form id="email-composer" class="flex-1 overflow-y-auto px-6 py-5 space-y-5" novalidate @submit.prevent="submit()">
        <div v-if="config && !config.canSend" role="alert" class="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2"><AlertTriangle class="size-4 shrink-0" /> Sending is not configured on the server (RESEND_API_KEY missing).</div>
        <div v-else-if="config?.fromReplaced" class="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground flex items-start gap-2">
          <Info class="size-4 shrink-0 mt-px" />
          <p>Sent from <span class="font-semibold text-foreground">{{ config.fromEmail }}</span> — {{ config.configuredFrom }} can't be the sender ({{ config.fromReplacedReason }}). <span class="text-foreground">{{ repliesTo }}</span></p>
        </div>

        <!-- Recipient & sequence -->
        <section class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div class="space-y-1.5 min-w-0">
            <Label>To <span class="text-destructive">*</span></Label>
            <Select v-model="form.contactId">
              <SelectTrigger class="w-full" :aria-invalid="!!errors.to"><SelectValue placeholder="Choose a contact" /></SelectTrigger>
              <SelectContent class="max-h-72">
                <SelectItem v-for="c in emailable" :key="c.id" :value="c.id">{{ c.fullName }}<span class="text-muted-foreground text-xs"> · {{ c.email }}{{ c.isActive ? '' : ' · former' }}</span></SelectItem>
                <SelectItem :value="OTHER">Another address…</SelectItem>
              </SelectContent>
            </Select>
            <Input v-if="form.contactId === OTHER" v-model="form.to" type="email" autocomplete="off" placeholder="name@dealership.com" class="mt-2" :aria-invalid="!!errors.to" />
            <p v-if="errors.to" class="text-xs text-destructive">{{ errors.to }}</p>
            <p v-if="bounced" class="text-[11px] text-rose-600 flex items-center gap-1"><AlertTriangle class="size-3" /> A previous email to this address bounced.</p>
          </div>
          <div class="space-y-1.5 min-w-0">
            <Label>Sequence</Label>
            <Select v-model="form.followUpOf">
              <SelectTrigger class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent class="max-h-72">
                <SelectItem :value="NONE">First email — new conversation</SelectItem>
                <SelectItem v-for="t in threads" :key="t.id" :value="t.id">Follow-up #{{ t.count }} to “{{ t.first.subject.slice(0, 40) }}”<span class="text-muted-foreground text-xs"> · {{ format(new Date(t.last.sentAt), 'MMM d') }}{{ t.replied ? ' · replied' : '' }}</span></SelectItem>
              </SelectContent>
            </Select>
            <p class="text-[11px] text-muted-foreground">{{ thread ? `Sent ${thread.count} time${thread.count > 1 ? 's' : ''} already to ${thread.to}${thread.replied ? ' — they replied' : ' — no reply yet'}.` : 'Starts a new sequence (counted as a first email).' }}</p>
          </div>
        </section>

        <!-- Template / campaign -->
        <section class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div class="space-y-1.5 min-w-0">
            <Label class="flex items-center gap-1.5"><FileText class="size-3.5 text-muted-foreground" /> Email</Label>
            <Select :model-value="form.templateId" @update:model-value="(v: any) => applyTemplate(String(v))">
              <SelectTrigger class="w-full" :aria-invalid="!!errors.template"><SelectValue placeholder="Choose the email" /></SelectTrigger>
              <SelectContent class="max-h-72">
                <SelectItem v-for="t in activeTemplates" :key="t.id" :value="t.id">{{ t.name }}<span class="text-muted-foreground text-xs"> · {{ t.category }}</span></SelectItem>
                <SelectItem v-if="template && !activeTemplates.some(t => t.id === template!.id)" :value="template.id">{{ template.name }}</SelectItem>
              </SelectContent>
            </Select>
            <p v-if="errors.template" class="text-xs text-destructive">{{ errors.template }}</p>
          </div>
          <div class="space-y-1.5 min-w-0">
            <Label class="flex items-center gap-1.5"><Megaphone class="size-3.5 text-muted-foreground" /> Campaign</Label>
            <Select v-model="form.campaignId">
              <SelectTrigger class="w-full"><SelectValue /></SelectTrigger>
              <SelectContent class="max-h-72">
                <SelectItem :value="NONE">No campaign</SelectItem>
                <SelectItem v-for="c in campaigns.filter(c => !c.archivedAt && c.status !== 'completed')" :key="c.id" :value="c.id">{{ c.name }}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </section>

        <!-- Subject -->
        <section class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <Label for="em-subject">Subject <span class="text-destructive">*</span></Label>
            <button v-if="subjectEdited && (subjectLine || thread)" type="button" class="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground" @click="resetSubject"><RotateCcw class="size-3" /> Use the automatic subject</button>
          </div>
          <div class="relative">
            <Input id="em-subject" v-model="subjectShown" autocomplete="off" :placeholder="subjectFilling ? 'Filling in from the latest audit…' : `${dealership?.name || 'Dealership'} | Inventory Audit: …`" class="font-medium" :class="subjectFilling && 'pr-9'" :aria-invalid="!!errors.subject" />
            <Loader2 v-if="subjectFilling" class="absolute right-3 top-1/2 -mt-2 size-4 animate-spin text-muted-foreground" />
          </div>
          <p v-if="errors.subject" class="text-xs text-destructive">{{ errors.subject }}</p>
          <p v-else-if="subjectEdited && template" class="text-[11px] text-amber-600">Typed over — sent as written and counted as a custom subject.</p>
          <p v-else-if="designed && !thread && subjectResolved && !noAudit" class="text-[11px] text-muted-foreground flex items-center gap-1"><Sparkles class="size-3" /> Written automatically{{ auditDate ? ` from the ${auditDate} audit` : '' }}.</p>
        </section>

        <!-- Version / subject-line experiment (only when there is a choice) -->
        <section v-if="template && designed && (template.versions.length > 1 || template.subjects.length > 1)" class="rounded-lg border bg-violet-500/[0.04] border-violet-500/20">
          <button type="button" class="w-full flex items-center gap-2 px-3 py-2 text-left text-xs" :aria-expanded="showVariants" @click="showVariants = !showVariants">
            <FlaskConical class="size-3.5 text-violet-600 dark:text-violet-300 shrink-0" />
            <span class="font-medium">{{ version?.label || `V${version?.version}` }}<template v-if="subjectLine && !subjectIsCustom"> · subject line {{ subjectLine.key }}</template></span>
            <span class="text-muted-foreground truncate">{{ activeVersions.length > 1 || activeSubjects.length > 1 ? 'picked automatically so every variant gets a fair test' : 'the version in use' }}</span>
            <ChevronDown class="size-4 ml-auto text-muted-foreground transition-transform shrink-0" :class="showVariants && 'rotate-180'" />
          </button>
          <div v-if="showVariants" class="grid grid-cols-1 sm:grid-cols-2 gap-3 px-3 pb-3">
            <div class="space-y-1 min-w-0">
              <Label class="text-xs">Design version</Label>
              <Select :model-value="form.templateVersion" @update:model-value="(v: any) => applyVersion(Number(v))">
                <SelectTrigger class="w-full h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="v in template.versions" :key="v.version" :value="v.version" :disabled="v.status !== 'active'">
                    {{ v.label || `V${v.version}` }} <span class="text-muted-foreground">· {{ used('versions', v.version) }} sent{{ v.status !== 'active' ? ' · retired' : '' }}</span>
                  </SelectItem>
                </SelectContent>
              </Select>
              <p v-if="activeVersions.length > 1" class="text-[10px] text-muted-foreground flex items-center gap-1"><Shuffle class="size-3" /> {{ activeVersions.length }} versions running — this one has the fewest sends.</p>
            </div>
            <div class="space-y-1 min-w-0">
              <Label class="text-xs">Subject line</Label>
              <Select :model-value="form.subjectVariant" @update:model-value="(v: any) => applySubject(String(v))">
                <SelectTrigger class="w-full h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent class="max-w-md">
                  <SelectItem v-for="s in template.subjects" :key="s.key" :value="s.key" :disabled="s.status !== 'active'">
                    {{ s.key }} · {{ s.text.slice(0, 50) }} <span class="text-muted-foreground">· {{ used('subjects', s.key) }} sent</span>
                  </SelectItem>
                </SelectContent>
              </Select>
              <p v-if="activeSubjects.length > 1" class="text-[10px] text-muted-foreground flex items-center gap-1"><Shuffle class="size-3" /> {{ activeSubjects.length }} subject lines rotating.</p>
            </div>
          </div>
        </section>

        <!-- No template to send -->
        <div v-if="libraryLoaded && !activeTemplates.length" role="alert" class="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-3 text-sm flex items-start gap-3">
          <AlertTriangle class="size-5 text-amber-600 shrink-0" />
          <p><span class="font-semibold">No email template is active.</span> Emails are sent from templates — open Email → Templates and activate one (the inventory-audit email is called “Missing Photos”).</p>
        </div>

        <!-- No audit to build the email from -->
        <div v-if="noAudit" role="alert" class="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-3 text-sm flex flex-wrap items-center gap-3">
          <AlertTriangle class="size-5 text-amber-600 shrink-0" />
          <p class="flex-1 min-w-[220px]"><span class="font-semibold">No inventory audit yet.</span> This email is built from the dealership's audit — the numbers, the flagged listings and their photos. Crawl the inventory first, then send.</p>
          <Button type="button" size="sm" class="gap-1.5" @click="goCrawl"><ScanSearch class="size-4" /> Crawl inventory</Button>
        </div>

        <!-- The email itself -->
        <section class="space-y-1.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <p class="text-sm font-medium leading-none">The email</p>
            <p v-if="designed" class="text-[11px] text-muted-foreground">Nothing to write — this is exactly what {{ contact?.firstName || 'the dealer' }} receives.<template v-if="auditDate && auditAgeDays !== null && auditAgeDays > 14"> <span class="text-amber-600">Numbers are {{ auditAgeDays }} days old ({{ auditDate }}).</span></template></p>
          </div>
          <p v-if="preview?.missing.length && !noAudit" class="text-[11px] text-amber-600 flex items-center gap-1"><AlertTriangle class="size-3 shrink-0" /> Nothing on file for: {{ preview.missing.map(fieldLabel).join(', ') }} — those spots stay empty.</p>
          <div v-if="previewError" role="alert" class="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertTriangle class="size-4 shrink-0" /><span class="flex-1">{{ previewError }}</span>
            <Button type="button" size="sm" variant="outline" class="h-7 text-xs" @click="loadPreview">Try again</Button>
          </div>
          <CrmEmailPreview v-model:device="device" :html="previewHtml" :subject="subjectResolved || preview?.subject || ''" :from="fromLine" :to="toLine" :loading="previewing" />
        </section>

        <p class="text-[11px] text-muted-foreground flex items-start gap-1.5"><Info class="size-3.5 shrink-0 mt-px" /> Logged to the relationship history as “Email sent”. A first email moves the dealership to Outreach Active; a reply moves it to Replied.</p>
      </form>

      <div v-if="duplicate" role="alertdialog" aria-label="Already sent" class="mx-6 my-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2.5 text-sm flex flex-wrap items-center gap-3">
        <AlertTriangle class="size-5 text-amber-600 shrink-0" />
        <p class="flex-1 min-w-[220px] leading-snug break-words">{{ duplicate }}</p>
        <div class="flex gap-2 ml-auto">
          <Button type="button" size="sm" variant="outline" :disabled="sending" @click="duplicate = ''">Don't send</Button>
          <Button type="button" size="sm" class="gap-1.5" :disabled="sending" @click="submit(true)"><Loader2 v-if="sending" class="size-4 animate-spin" /><Send v-else class="size-4" /> Send anyway</Button>
        </div>
      </div>
      <div v-if="sendError" role="alert" class="mx-6 my-3 rounded-lg border border-rose-500/40 bg-rose-500/5 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
        <AlertTriangle class="size-4 shrink-0 mt-px" /><p class="flex-1 leading-relaxed">{{ sendError }}</p>
      </div>
      <SheetFooter class="px-6 py-4 border-t flex-row items-center gap-2">
        <Button v-if="pdfUrl" as="a" :href="pdfUrl" variant="ghost" size="sm" class="gap-1.5 text-xs mr-auto"><FileDown class="size-4" /> Save as PDF</Button>
        <span v-else class="mr-auto" />
        <Button type="button" variant="ghost" :disabled="sending" @click="isOpen = false">Cancel</Button>
        <Button type="submit" form="email-composer" :disabled="blocked" class="min-w-28 gap-2"><Loader2 v-if="sending" class="size-4 animate-spin" /><template v-else><Send class="size-4" /> Send</template></Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
