<script setup lang="ts">
import type { CrmContact, CrmDealership, CrmInteraction } from '~/composables/useCrmDealerships'
import { verificationState } from '~/composables/useCrmDealerships'
import { ChevronDown, Copy, Ellipsis, Mail, Pencil, Phone, RotateCcw, ShieldCheck, Smartphone, Star, UserMinus, UserPlus } from 'lucide-vue-next'
import { format, formatDistanceToNow } from 'date-fns'
import { toast } from 'vue-sonner'

/** The people at one dealer: how to reach each of them, and when you last spoke. */
const props = defineProps<{ dealership: CrmDealership, contacts: CrmContact[], interactions: CrmInteraction[], canEdit: boolean, busy: string | null }>()
const emit = defineEmits<{ add: [], edit: [c: CrmContact], handover: [c: CrmContact], verify: [c: CrmContact], primary: [c: CrmContact], reactivate: [c: CrmContact], write: [c: CrmContact] }>()
const customer = computed(() => !!props.dealership.dealerId)
const active = computed(() => props.contacts.filter(c => c.isActive).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)))
const former = computed(() => props.contacts.filter(c => !c.isActive).sort((a, b) => (b.inactiveAt || '').localeCompare(a.inactiveAt || '')))
const byId = computed(() => new Map(props.contacts.map(c => [c.id, c.fullName])))
const showFormer = ref(false)
const last = (c: CrmContact) => props.interactions.filter(i => !i.voidedAt && i.contactId === c.id).reduce<CrmInteraction | null>((m, i) => !m || i.occurredAt > m.occurredAt ? i : m, null)
const METHOD: Record<string, string> = { email: 'email', phone: 'office phone', mobile: 'mobile', text: 'text message', 'in-person': 'a visit' }
const checked = (c: CrmContact) => c.lastVerifiedAt ? `Details checked ${formatDistanceToNow(new Date(c.lastVerifiedAt), { addSuffix: true })}` : 'Details never checked'
async function copy(t: string) { try { await navigator.clipboard.writeText(t); toast.success('Copied') } catch { toast.error('Could not copy') } }
</script>

<template>
  <div>
    <div class="c-bar"><p class="c-mid flex-1">{{ customer ? 'This dealer is a customer now. Change its people on the customer page, so invoices stay right.' : 'Who to ask for. People who leave are kept, so the history still makes sense.' }}</p><NuxtLink v-if="canEdit && customer" :to="`/dealers/${dealership.dealerId}/contacts`" class="c-btn is-pri">Open customer contacts</NuxtLink><button v-else-if="canEdit" type="button" class="c-btn is-pri" @click="emit('add')"><UserPlus class="size-[18px]" />Add a contact</button></div>
    <div v-if="!active.length" class="c-card c-empty"><h2 class="c-h2">Nobody yet</h2><p>Add the owner, the general manager or whoever you talk to.</p></div>
    <ul v-else class="dp">
      <li v-for="c in active" :key="c.id" class="c-card c-pad">
        <div class="flex items-start gap-3"><div class="min-w-0 flex-1"><h2 class="c-h2">{{ c.fullName }}</h2><p class="c-mid">{{ c.jobTitle || c.role }}<template v-if="c.jobTitle && c.jobTitle !== c.role"> ({{ c.role }})</template></p></div><span v-if="c.isPrimary" class="c-tag is-blue">Main contact</span>
          <DropdownMenu v-if="canEdit"><DropdownMenuTrigger as-child><button type="button" class="c-btn dp-more" :aria-label="`More for ${c.fullName}`"><Ellipsis class="size-5" /></button></DropdownMenuTrigger><DropdownMenuContent align="end" class="c-pop c-menu"><DropdownMenuItem @click="emit('edit', c)"><Pencil class="size-[18px]" />Edit details</DropdownMenuItem><DropdownMenuItem v-if="!c.isPrimary" @click="emit('primary', c)"><Star class="size-[18px]" />Make main contact</DropdownMenuItem><DropdownMenuItem v-if="c.email" @click="copy(c.email)"><Copy class="size-[18px]" />Copy the email</DropdownMenuItem><DropdownMenuItem v-if="c.mobile || c.phone" @click="copy(c.mobile || c.phone)"><Copy class="size-[18px]" />Copy the number</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem @click="emit('handover', c)"><UserMinus class="size-[18px]" />No longer works there</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>
        <div class="dp-reach"><a v-if="c.mobile" :href="`tel:${c.mobile}`" class="c-btn is-soft"><Smartphone class="size-[18px]" />{{ c.mobile }}</a><a v-if="c.phone" :href="`tel:${c.phone}`" class="c-btn is-soft"><Phone class="size-[18px]" />{{ c.phone }}</a><button v-if="c.email && canEdit && !dealership.archivedAt" type="button" class="c-btn is-soft" @click="emit('write', c)"><Mail class="size-[18px]" /><span>{{ c.email }}</span></button><a v-else-if="c.email" :href="`mailto:${c.email}`" class="c-btn is-soft"><Mail class="size-[18px]" /><span>{{ c.email }}</span></a><p v-if="!c.email && !c.phone && !c.mobile" class="c-warn">No phone and no email. <button v-if="canEdit" type="button" class="c-link" @click="emit('edit', c)">Add one</button></p></div>
        <p class="c-mid"><template v-if="last(c)">Last contact {{ formatDistanceToNow(new Date(last(c)!.occurredAt), { addSuffix: true }) }}: {{ last(c)!.typeLabel.toLowerCase() }}.</template><template v-else>Not contacted yet.</template><template v-if="c.preferredContactMethod"> Best by {{ METHOD[c.preferredContactMethod] || c.preferredContactMethod }}.</template></p>
        <p v-if="c.notes" class="c-say mt-3 whitespace-pre-wrap" style="overflow-wrap: anywhere">{{ c.notes }}</p>
        <p class="c-mute mt-2" :class="['stale', 'never'].includes(verificationState(c.lastVerifiedAt)) && 'c-warn'">{{ checked(c) }}.<template v-if="c.precededById && byId.get(c.precededById)"> Took over from {{ byId.get(c.precededById) }}.</template> <button v-if="canEdit && verificationState(c.lastVerifiedAt) !== 'fresh'" type="button" class="c-link" :disabled="busy === `verify-${c.id}`" @click="emit('verify', c)"><ShieldCheck class="size-4" />Still right</button></p>
      </li>
    </ul>
    <section v-if="former.length" class="mt-5"><button type="button" class="c-link" :aria-expanded="showFormer" @click="showFormer = !showFormer">{{ former.length }} {{ former.length === 1 ? 'person' : 'people' }} who left<ChevronDown class="size-4 transition-transform" :class="showFormer && 'rotate-180'" /></button>
      <ul v-if="showFormer" class="c-card c-rows mt-3"><li v-for="c in former" :key="c.id" class="flex-wrap"><div class="min-w-0 flex-1"><p class="font-semibold">{{ c.fullName }}</p><p class="c-mid">{{ c.jobTitle || c.role }}. Left {{ c.inactiveAt ? format(new Date(c.inactiveAt), 'MMM d, yyyy') : '' }}{{ c.inactiveReason ? `, ${c.inactiveReason}` : '' }}.<template v-if="c.succeededById && byId.get(c.succeededById)"> {{ byId.get(c.succeededById) }} took over.</template></p><p class="c-mute break-words">{{ [c.mobile || c.phone, c.email].filter(Boolean).join(', ') }}</p></div><button v-if="canEdit" type="button" class="c-btn is-line" :disabled="busy === `react-${c.id}`" @click="emit('reactivate', c)"><RotateCcw class="size-[18px]" />Works there again</button></li></ul></section>
  </div>
</template>

<style scoped>
.dp { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); gap: 16px; align-items: start; } .dp-more { width: 42px; padding: 0; margin: -6px -8px 0 0; }
.dp-reach { display: grid; gap: 8px; margin: 14px 0; } .dp-reach .c-btn { justify-content: flex-start; min-width: 0; } .dp-reach span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
