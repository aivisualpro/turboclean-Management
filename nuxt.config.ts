import tailwindcss from '@tailwindcss/vite'
// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  spaLoadingTemplate: false,
  devtools: { enabled: false },

  devServer: {
    port: 1002,
    host: '0.0.0.0',
  },

  watch: ['~/app.config.ts'],

  css: ['~/assets/css/tailwind.css'],
  vite: {
    plugins: [
      tailwindcss() as any,
    ],
    optimizeDeps: {
      include: [
        'pinia',
        'reka-ui',
        'class-variance-authority',
        'vue-sonner',
        'clsx',
        'tailwind-merge',
        'three',
        'lucide-vue-next',
        '@number-flow/vue',
        '@internationalized/date',
        '@unovis/ts',
        '@unovis/vue',
        'nanoid',
        'vuedraggable',
        'embla-carousel-vue',
        '@tanstack/vue-table',
        'zod',
        'vee-validate',
        '@vee-validate/zod',
        'date-fns',
        'vaul-vue',
      ],
    },
    server: {
      watch: {
        ignored: ['**/node_modules/**', '**/.git/**'],
      },
    },
  },

  components: [
    {
      path: '~/components',
      extensions: ['.vue'],
    },
  ],

  modules: [
    'shadcn-nuxt',
    '@vueuse/nuxt',
    '@nuxt/eslint',
    '@nuxt/icon',
    '@pinia/nuxt',
    '@nuxtjs/color-mode',
    '@nuxt/fonts',
  ],

  shadcn: {
    /**
     * Prefix for all the imported component
     */
    prefix: '',
    /**
     * Directory that the component lives in.
     * @default "~/components/ui"
     */
    componentDir: '~/components/ui',
  },

  colorMode: {
    classSuffix: '',
  },

  eslint: {
    config: {
      standalone: false,
    },
  },

  fonts: {
    defaults: {
      weights: [300, 400, 500, 600, 700, 800],
    },
  },



  imports: {
    dirs: [
      './lib',
    ],
  },

  nitro: {
    // Vercel: the Inventory Scanner runs a whole scan inside one request (Pro plan maximum = 800 s,
    // needs Fluid compute). Normal requests are unaffected — they still finish in milliseconds.
    // memory only counts WITHOUT Fluid compute. With Fluid (needed for 800 s) Vercel ignores it: the size is
    // Project → Settings → Functions (Standard 2 GB, Performance 4 GB). The crawler adapts to it — one crawl
    // at a time per server below 3.5 GB (reserveCrawl in scanner-session.ts).
    vercel: {
      functions: { maxDuration: 800, memory: 3009 },
      // Batch-scan autopilot safety net: every minute, restart any dealership whose scan stalled
      // (server cut off, crash) from its last checkpoint. Set CRON_SECRET in Vercel to lock it down.
      // Monthly, weekly and daily invoices: every 5 minutes, send the automations that are due (once per period each).
      // AppSheet safety net: every hour, add any work order from the last 3 days that never reached the app.
      config: { crons: [
        { path: '/api/scanner/batches/tick', schedule: '* * * * *' },
        { path: '/api/cron/appsheet-reconcile', schedule: '23 * * * *' },
        { path: '/api/cron/process-monthly', schedule: '*/5 * * * *' },
        { path: '/api/cron/process-invoice-automations', schedule: '*/5 * * * *' },
      ] } as any,
    },
  },

  compatibilityDate: '2024-12-14',
})

