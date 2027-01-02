<script setup lang="ts">
import { ChartColumn, Ellipsis, GitBranch, History, LayoutGrid, LogOut, Mail, Paintbrush, Plus, Store, Sun, Target, UserPlus, Wrench } from 'lucide-vue-next'
import type { CrmDealership } from '~/composables/useCrmDealerships'
import '~/assets/css/crm.css'

/**
 * The CRM's frame: its own short menu, one search box for every page, and the page.
 * Only pages under /crm/new use it (the earlier view at /crm keeps the app's own layout) (definePageMeta({ layout: 'crm' })).
 *
 * Pages with `crmScreen: true` draw their own heading. The others keep their earlier design and get the
 * app's page header. That header is always present (hidden when not needed), because the crawler and
 * Mission Control put their title and controls into it while they are open.
 */
const route = useRoute()
// Windows open at the end of <body>, outside this frame: the class lets them take the same look.
useHead({ bodyAttrs: { class: 'crm-new' } })
const { workHeader } = usePageHeader()
const { user, logout } = useAuth()
const { isMenuVisible, isActionAllowed } = usePermissions()
const ownHeading = computed(() => !!route.meta.crmScreen)

interface Item { label: string, icon: any, to: string, title: string, also: string[] }
// `title` is the menu name the workspace permissions know; `also` are the pages that live behind the item.
const MAIN: Item[] = [
  { label: 'Today', icon: Sun, to: '/crm/new/today', title: 'Today', also: [] },
  { label: 'Dealers', icon: Store, to: '/crm/new/dealership', title: 'Dealership', also: [] },
  { label: 'Pipeline', icon: GitBranch, to: '/crm/new/pipeline', title: 'Pipeline', also: ['/crm/new/won', '/crm/new/lost'] },
  { label: 'Email', icon: Mail, to: '/crm/new/email', title: 'Email', also: [] },
]
const SECOND: Item[] = [
  { label: 'Goals', icon: Target, to: '/crm/new/goals', title: 'Goals', also: [] },
  { label: 'Reports', icon: ChartColumn, to: '/crm/new/dashboard', title: 'CRM Dashboard', also: ['/crm/new/analytics', '/crm/new/time'] },
  { label: 'Tools', icon: Wrench, to: '/crm/new/data-quality', title: 'Data quality', also: [] },
]
const main = computed(() => MAIN.filter(i => isMenuVisible(i.title)))
const second = computed(() => SECOND.filter(i => isMenuVisible(i.title)))
const here = (i: Item) => [i.to, ...i.also].some(p => route.path === p || route.path.startsWith(`${p}/`))

// Replies nobody has looked at yet.
const { getStats } = useCrmEmail()
const replies = useState<number>('crm-replies-waiting', () => 0)
async function loadReplies() {
  try { const s: any = await getStats({ groupBy: 'none' }); replies.value = (Number(s?.unclassifiedReplies) || 0) + (Number(s?.unmatchedReplies) || 0) } catch { /* the badge is a hint only */ }
}
onMounted(loadReplies)
watch(() => route.path, (p, before) => { if (before === '/crm/new/email' && p !== before) loadReplies() })

/** The hidden header of the new screens is not part of the page the server sends. */
const ready = ref(false)
onMounted(() => { ready.value = true })
const canAdd = computed(() => isActionAllowed('crm_dealership', 'Add'))
const showNew = ref(false)
const showSwitch = ref(false)
const showTheme = ref(false)
const moreOpen = ref(false)
function added(d: CrmDealership) { navigateTo(`/crm/new/dealership/${d.id}`) }
/** The same page in the earlier view. */
const oldView = computed(() => route.path.replace('/crm/new/', '/crm/'))
const initials = computed(() => (user.value?.name || user.value?.email || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase())
const phone = useMediaQuery('(max-width: 899.98px)')
const scroller = ref<HTMLElement | null>(null)
watch(() => route.path, () => scroller.value?.scrollTo({ top: 0 }), { flush: 'post' })
</script>

<template>
  <SidebarProvider class="!min-h-0">
    <div class="c-app" data-testid="crm-app">
      <nav class="c-rail" aria-label="CRM">
        <NuxtLink to="/crm/new/today" class="c-logo" aria-label="ZRZ OPS, go to Today">ZRZ <b>OPS</b></NuxtLink>
        <p class="c-rail-label">Sales</p>
        <NuxtLink v-for="i in main" :key="i.to" :to="i.to" class="c-rail-item" :aria-current="here(i) ? 'page' : undefined" :title="i.label">
          <component :is="i.icon" class="size-5 shrink-0" :stroke-width="1.75" /><span>{{ i.label }}</span><i v-if="i.label === 'Email' && replies" :aria-label="`${replies} replies to review`">{{ replies }}</i>
        </NuxtLink>
        <p v-if="second.length" class="c-rail-label is-next">Manage</p>
        <NuxtLink v-for="i in second" :key="i.to" :to="i.to" class="c-rail-item" :aria-current="here(i) ? 'page' : undefined" :title="i.label">
          <component :is="i.icon" class="size-5 shrink-0" :stroke-width="1.75" /><span>{{ i.label }}</span>
        </NuxtLink>
        <div class="flex-1" />
        <ClientOnly><div v-if="!phone" class="c-timer"><CrmTimer /></div></ClientOnly>
        <button type="button" class="c-rail-item is-small" title="Switch workspace" @click="showSwitch = true"><LayoutGrid class="size-[18px] shrink-0" :stroke-width="1.75" /><span>Switch workspace</span></button>
        <NuxtLink :to="oldView" class="c-rail-item is-small" title="Old view"><History class="size-[18px] shrink-0" :stroke-width="1.75" /><span>Old view</span></NuxtLink>
      </nav>

      <div class="c-main">
        <header class="c-top">
          <CrmTopSearch />
          <button v-if="canAdd" type="button" class="c-btn c-hide-phone !px-2.5" style="color: var(--c-blueink)" @click="showNew = true"><Plus class="size-[18px]" />Add</button>
          <div class="flex-1" />
          <DropdownMenu>
            <DropdownMenuTrigger as-child><button type="button" class="c-avatar" :aria-label="`Your account, ${user?.name || ''}`">{{ initials }}</button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="c-pop c-menu">
              <DropdownMenuLabel>{{ user?.name }}</DropdownMenuLabel>
              <DropdownMenuItem @click="showTheme = true"><Paintbrush class="size-[18px]" />Theme</DropdownMenuItem>
              <DropdownMenuItem @click="logout"><LogOut class="size-[18px]" />Log out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <div class="c-body" :class="(!ownHeading || workHeader) && 'c-legacy'">
          <LayoutHeader v-if="!ownHeading || workHeader || ready" v-show="!ownHeading || workHeader" />
          <div class="c-body">
            <div ref="scroller" class="c-scroll" :inert="!!workHeader" data-crm-scroll>
              <div :class="ownHeading ? 'relative min-h-full' : 'c-legacy-inner @container/main'"><slot /></div>
            </div>
            <div id="page-work" class="pointer-events-none absolute inset-0 z-20" />
          </div>
        </div>
      </div>

      <nav class="c-bottom" aria-label="CRM">
        <NuxtLink v-for="i in main.slice(0, 2)" :key="i.to" :to="i.to" :aria-current="here(i) ? 'page' : undefined"><component :is="i.icon" class="size-[22px]" :stroke-width="1.75" />{{ i.label }}</NuxtLink>
        <button v-if="canAdd" type="button" @click="showNew = true"><UserPlus class="size-[22px]" :stroke-width="1.75" />Add</button>
        <NuxtLink v-for="i in main.slice(3)" :key="i.to" :to="i.to" :aria-current="here(i) ? 'page' : undefined"><component :is="i.icon" class="size-[22px]" :stroke-width="1.75" />{{ i.label }}<i v-if="replies">{{ replies }}</i></NuxtLink>
        <button type="button" aria-haspopup="dialog" :aria-expanded="moreOpen" @click="moreOpen = true"><Ellipsis class="size-[22px]" :stroke-width="1.75" />More</button>
      </nav>
    </div>

    <Sheet v-model:open="moreOpen">
      <SheetContent side="bottom" class="c-pop c-more">
        <SheetHeader class="sr-only"><SheetTitle>More</SheetTitle><SheetDescription>Other CRM pages</SheetDescription></SheetHeader>
        <NuxtLink v-for="i in [...main.slice(2, 3), ...second]" :key="i.to" :to="i.to" :aria-current="here(i) ? 'page' : undefined" @click="moreOpen = false"><component :is="i.icon" class="size-5" :stroke-width="1.75" />{{ i.label }}</NuxtLink>
        <div class="c-more-timer"><CrmTimer v-if="phone" /></div>
        <button type="button" @click="moreOpen = false; showSwitch = true"><LayoutGrid class="size-5" :stroke-width="1.75" />Switch workspace</button>
        <NuxtLink :to="oldView" @click="moreOpen = false"><History class="size-5" :stroke-width="1.75" />Old view</NuxtLink>
      </SheetContent>
    </Sheet>

    <CrmWorkspaceSwitch v-model:open="showSwitch" />
    <CrmDealershipForm v-model:open="showNew" @saved="added" />
    <Dialog v-model:open="showTheme">
      <DialogContent>
        <DialogHeader><DialogTitle>Theme</DialogTitle><DialogDescription>Light or dark, and the colour of the other workspaces</DialogDescription></DialogHeader>
        <ThemeCustomize />
      </DialogContent>
    </Dialog>
  </SidebarProvider>
</template>

<style scoped>
:global(.c-more) { padding: 12px 12px calc(12px + env(safe-area-inset-bottom, 0px)) !important; border-radius: 16px 16px 0 0 !important; gap: 2px !important; }
:global(.c-more > a), :global(.c-more > button:not([data-slot])) { display: flex; align-items: center; gap: 14px; min-height: 48px; padding: 0 12px; border-radius: 10px; font-weight: 500; }
:global(.c-more > a[aria-current]) { background: var(--c-tint); color: var(--c-blueink); }
:global(.c-more-timer) { padding: 4px 12px; }
:global(.c-more-timer button span) { display: inline !important; font-size: 16px !important; }
</style>
