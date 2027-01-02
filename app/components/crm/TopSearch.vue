<script setup lang="ts">
import { Loader2, Search as SearchIcon, X } from 'lucide-vue-next'

/** Find a dealer, a person or a phone number from any CRM page. "/" focuses it, arrows and Enter pick. */
interface Hit { id: string, name: string, city: string, state: string, group: string, stage: string, phone: string, matchedPerson: boolean, contact: { name: string, title: string, phone: string } | null }
const box = ref<HTMLElement | null>(null)
const field = ref<HTMLInputElement | null>(null)
const q = ref('')
const open = ref(false)
const scope = ref<'all' | 'mine'>('all')
const hits = ref<Hit[]>([])
const total = ref(0)
const at = ref(0)
const busy = ref(false)
const failed = ref(false)
const asked = ref('')
let seq = 0

const run = useDebounceFn(async () => {
  const text = q.value.trim()
  if (text.length < 2) { seq++; hits.value = []; asked.value = ''; busy.value = false; return }
  const me = ++seq
  busy.value = true
  try {
    const r = await $fetch<{ results: Hit[], total?: number }>('/api/crm/search', { query: { q: text, scope: scope.value } })
    if (me !== seq) return
    hits.value = r.results; total.value = r.total || 0; at.value = 0; asked.value = text; failed.value = false
  }
  catch { if (me === seq) { failed.value = true; hits.value = [] } }
  finally { if (me === seq) busy.value = false }
}, 180)
watch([q, scope], () => { open.value = true; run() })

function go(h?: Hit) {
  if (!h) return
  open.value = false; q.value = ''; field.value?.blur()
  navigateTo(`/crm/new/dealership/${h.id}`)
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); open.value = true
    if (hits.value.length) at.value = (at.value + (e.key === 'ArrowDown' ? 1 : -1) + hits.value.length) % hits.value.length
  }
  else if (e.key === 'Enter') { e.preventDefault(); if (asked.value === q.value.trim()) go(hits.value[at.value]) }
  else if (e.key === 'Escape') { if (open.value && q.value) open.value = false; else { q.value = ''; field.value?.blur() } }
}
const typing = (t: EventTarget | null) => { const el = t as HTMLElement | null; return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) }
onKeyStroke('/', (e) => { if (!typing(e.target) && !e.metaKey && !e.ctrlKey && !document.querySelector('[role="dialog"][data-state="open"]')) { e.preventDefault(); field.value?.focus() } })
onClickOutside(box, () => { open.value = false })
const showList = computed(() => open.value && q.value.trim().length >= 2)
</script>

<template>
  <div ref="box" class="c-search" role="search">
    <SearchIcon class="size-[18px] shrink-0" aria-hidden="true" />
    <input
      ref="field" v-model="q" type="text" inputmode="search" autocomplete="off" spellcheck="false" placeholder="Find a dealer, person or phone number"
      role="combobox" aria-label="Find a dealer, person or phone number" :aria-expanded="showList" aria-controls="crm-search-list" aria-autocomplete="list"
      :aria-activedescendant="showList && hits.length ? `crm-hit-${at}` : undefined" @focus="open = true" @keydown="onKey"
    >
    <button v-if="q" type="button" aria-label="Clear the search" class="grid size-8 place-items-center" @click="q = ''; field?.focus()"><X class="size-4" /></button>
    <kbd v-else class="c-hide-phone">/</kbd>

    <div v-if="showList" class="c-pop c-results">
      <ul id="crm-search-list" role="listbox" aria-label="Dealers found">
        <li v-for="(h, i) in hits" :id="`crm-hit-${i}`" :key="h.id" role="option" :aria-selected="i === at" @mouseenter="at = i" @click="go(h)">
          <span class="min-w-0 flex-1">
            <b>{{ h.name }}</b>
            <span class="c-mute block truncate">{{ [[h.city, h.state].filter(Boolean).join(', '), h.group].filter(Boolean).join(' · ') || 'No address yet' }}</span>
          </span>
          <span class="min-w-0 max-w-[45%] text-right">
            <template v-if="h.contact"><span class="block truncate">{{ h.contact.name }}</span><span class="c-mute block truncate">{{ h.contact.title || h.contact.phone }}</span></template>
            <span v-else class="c-mute">No contact person</span>
          </span>
        </li>
      </ul>
      <p v-if="failed" class="c-none" role="alert">The search did not go through. Check your connection and type again.</p>
      <p v-else-if="busy && !hits.length" class="c-none"><Loader2 class="inline size-4 animate-spin" /> Looking</p>
      <p v-else-if="!hits.length && asked" class="c-none">Nothing matches “{{ asked }}”{{ scope === 'mine' ? ' in your dealers' : '' }}</p>
      <div class="c-scope">
        <span class="c-mute">{{ total > hits.length ? `${hits.length} of ${total} shown` : 'Looking in' }}</span>
        <button type="button" :aria-pressed="scope === 'all'" @click="scope = 'all'">Every territory</button>
        <button type="button" :aria-pressed="scope === 'mine'" @click="scope = 'mine'">Only my dealers</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.c-search { position: relative; width: 480px; max-width: 100%; min-width: 0; flex: 0 1 auto; height: 44px; display: flex; align-items: center; gap: 10px; padding: 0 6px 0 12px; border: 1px solid var(--c-line); border-radius: 10px; background: var(--c-bg); color: var(--c-mute); }
.c-search:focus-within { border-color: var(--c-blue); box-shadow: 0 0 0 3px color-mix(in srgb, var(--c-blue) 25%, transparent); background: var(--c-card); }
.c-search input { flex: 1; min-width: 0; height: 100%; background: none; border: 0; outline: 0; color: var(--c-ink); font-size: 16px; text-overflow: ellipsis; }
.c-search input::placeholder { color: var(--c-mute); }
kbd { font: 500 13px/22px var(--font-sans); min-width: 22px; padding: 0 6px; margin-right: 6px; text-align: center; border: 1px solid var(--c-line); border-radius: 6px; background: var(--c-card); }
.c-results { position: absolute; z-index: 50; top: calc(100% + 6px); left: 0; width: 100%; min-width: min(480px, calc(100vw - 32px)); overflow: hidden; }
.c-results ul { max-height: min(60vh, 480px); overflow-y: auto; padding: 6px; }
.c-results li { display: flex; gap: 16px; align-items: center; padding: 8px 12px; border-radius: 8px; cursor: pointer; color: var(--c-ink); }
.c-results li[aria-selected="true"] { background: var(--c-tint); }
.c-results b { font-weight: 600; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.c-none { padding: 6px 18px 16px; color: var(--c-mid); }
.c-scope { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; padding: 8px 18px; border-top: 1px solid var(--c-line); font-size: 14px; }
.c-scope button { min-height: 32px; padding: 0 10px; border-radius: 8px; color: var(--c-mid); font-weight: 500; }
.c-scope button[aria-pressed="true"] { background: var(--c-tint); color: var(--c-blueink); }
</style>
