<script setup lang="ts">
/** "Switch workspace": every page outside the CRM this person may open, in one list. */
const open = defineModel<boolean>('open', { default: false })
const { groups } = useNavFavorites()
const places = computed(() => groups.value.filter(g => g.heading !== 'CRM'))
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="c-pop c-switch sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle class="c-h2">Switch workspace</DialogTitle>
        <DialogDescription class="c-mid text-base">You are in the CRM. Everything else in ZRZ OPS is here.</DialogDescription>
      </DialogHeader>
      <div class="c-places">
        <section v-for="g in places" :key="g.heading">
          <h3 class="c-h3">{{ g.heading }}</h3>
          <NuxtLink v-for="p in g.items" :key="p.link" :to="p.link" @click="open = false"><Icon :name="p.icon || 'i-lucide-circle'" class="size-5 shrink-0" />{{ p.title }}</NuxtLink>
        </section>
      </div>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.c-places { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px; max-height: 65vh; overflow-y: auto; }
.c-places h3 { padding: 0 12px 6px; }
.c-places a { display: flex; align-items: center; gap: 12px; min-height: 42px; padding: 0 12px; border-radius: 10px; color: var(--c-mid); font-weight: 500; }
.c-places a:hover { background: var(--c-tint); color: var(--c-ink); }
</style>
