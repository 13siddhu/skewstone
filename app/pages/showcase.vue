<script setup lang="ts">
import '@unkn0wn1/liquid-glass-vue/style.css'
// Public Skewstone showcase: Liquid Glass (Vue port) on the Riverside pantry demo content (served at showcase.skewstone.com).
// Public, server-rendered. The components paint a plain CSS look on the server and draw the glass after mount,
// so this page is complete without WebGL2 and with reduced motion.
definePageMeta({ layout: false })
useHead({ title: 'Riverside pantry · Skewstone showcase with Liquid Glass', meta: [{ name: 'robots', content: 'noindex' }] })

const steps = [
  { value: 'get', label: 'Get food' },
  { value: 'give', label: 'Give food' },
  { value: 'volunteer', label: 'Volunteer' },
] as const
type Step = (typeof steps)[number]['value']
const step = ref<Step>('get')

const panels: Record<Step, { title: string; text: string; facts: string[] }> = {
  get: {
    title: 'Collect a bag, no questions',
    text: 'Come in on any open afternoon and take what your household needs. There is no form and no proof of anything.',
    facts: ['Open weekday afternoons', '18 Harbour Lane, Riverside', 'Bring your own bag if you can'],
  },
  give: {
    title: 'Share groceries or a little money',
    text: 'Tins, rice and pasta are always welcome. Fresh food goes out the same day, so please check the list first.',
    facts: ['Drop-off 10:00 to 14:00', 'Fresh food: ring ahead', 'Gifts of money buy what we run short of'],
  },
  volunteer: {
    title: 'Two hours on a weekday afternoon',
    text: 'Pack bags, greet neighbours or sort the van. We show you everything on your first visit.',
    facts: ['12 neighbours on the rota', 'Fridays need most help', 'A short chat, then a trial shift'],
  },
}
const panel = computed(() => panels[step.value])

const amount = ref(25)
const monthly = ref(false)
const presets = [10, 25, 50, 100] as const
// Sample only: the button confirms the figure on the page. Nothing is charged.
const setGift = () => new Promise<void>((resolve) => setTimeout(resolve, 800))
const impact = computed(() => {
  const bags = Math.max(1, Math.round(amount.value / 5))
  return `${bags} ${bags === 1 ? 'bag' : 'bags'} of groceries${monthly.value ? ' every month' : ''}`
})
</script>

<template>
  <main class="gp">
    <section class="gp-hero" aria-labelledby="gp-title">
      <p class="gp-demo">Public Skewstone demo with Liquid Glass. The Riverside pantry and everything on this page are fictional.</p>
      <div class="gp-hero-in">
        <h1 id="gp-title" class="gp-serif">Fresh food<br>for Riverside</h1>
        <p class="gp-lede">The pantry team shares groceries from 18 Harbour Lane, Riverside.</p>
        <div class="gp-actions">
          <GlassButton material="tinted" size="lg" class="gp-cta" as="a" href="#take-part">Get food</GlassButton>
          <GlassButton size="lg" as="a" href="#give">Give food</GlassButton>
        </div>
      </div>
    </section>

    <section id="take-part" class="gp-section gp-take" aria-labelledby="gp-take-title">
      <div class="gp-wrap">
        <h2 id="gp-take-title" class="gp-serif">How you can take part</h2>
        <GlassTabs v-model="step" ariaLabel="Ways to take part" name="step" :options="steps" size="lg" class="gp-tabs" />
        <div class="gp-card-wrap">
          <GlassCard class="gp-card" :tint="0.5" :blur="6" aria-live="polite">
            <h3 class="gp-card-title">{{ panel.title }}</h3>
            <p>{{ panel.text }}</p>
            <ul class="gp-facts">
              <li v-for="fact in panel.facts" :key="fact">{{ fact }}</li>
            </ul>
          </GlassCard>
        </div>
      </div>
    </section>

    <section id="give" class="gp-section gp-give" aria-labelledby="gp-give-title">
      <div class="gp-wrap gp-narrow">
        <h2 id="gp-give-title" class="gp-serif">Give food</h2>
        <p class="gp-sub">Pick a usual amount or move the slider. Sample figures; nothing is charged.</p>
        <div class="gp-controls">
          <GlassButtonGroup aria-label="Usual amounts" class="gp-presets">
            <GlassButtonGroupItem
              v-for="n in presets"
              :key="n"
              :aria-pressed="amount === n ? 'true' : 'false'"
              :class="amount === n ? 'gp-preset-on' : undefined"
              @click="amount = n"
            >£{{ n }}</GlassButtonGroupItem>
          </GlassButtonGroup>
          <GlassRangeSlider v-model="amount" label="Gift amount" :min="5" :max="100" :step="5" start-icon="none" show-value color="#2f6b4f" name="amount" />
          <GlassSwitch v-model="monthly" label="Give every month" color="#2f6b4f" name="monthly" />
          <GlassActionButton
            material="tinted"
            class="gp-cta gp-set"
            pending-label="Setting it"
            success-label="That's set"
            :reset-after="2200"
            :on-action="setGift"
          >Set this gift</GlassActionButton>
        </div>
        <p class="gp-impact" role="status">
          <strong>£{{ amount }}</strong> packs {{ impact }}.
        </p>
      </div>
    </section>

    <footer class="gp-foot">
      Glass components: <a href="https://github.com/unkn0wn1/liquid-glass">Liquid Glass for Vue</a>, a port of
      <a href="https://github.com/bilalgursen/liquid-glass">Liquid Glass UI</a> by Bilal Abdullah Gürşen (MIT).
    </footer>
  </main>
</template>

<style>
.gp {
  --gp-ink: #1c2a22;
  --gp-muted: #4d5f55;
  --gp-cream: #f7f3e8;
  --gp-sand: #ece7d3;
  --gp-green: #2f6b4f;
  --gp-clay: #c4623d;
  min-height: 100vh;
  color: var(--gp-ink);
  background: var(--gp-cream);
  font-family: var(--font-sans);
  /* The glass canvases are a little larger than their controls; never let them widen the page. */
  overflow-x: clip;
}
html.dark .gp {
  --gp-ink: #eef2ec;
  --gp-muted: #a9b8ad;
  --gp-cream: #121a15;
  --gp-sand: #19251e;
}
.gp-serif { font-family: 'Source Serif 4', Charter, 'Iowan Old Style', Georgia, 'Times New Roman', serif; letter-spacing: -0.01em; }

/* Hero: a deep green scene with soft light, like the showcase photo hero. */
.gp-hero {
  position: relative;
  min-height: 34rem;
  display: grid;
  align-content: end;
  padding: 0 1.5rem 4rem;
  color: #fff;
  background:
    radial-gradient(60% 70% at 78% 18%, rgb(224 168 109 / 0.55), transparent 60%),
    radial-gradient(50% 60% at 12% 85%, rgb(120 190 150 / 0.45), transparent 62%),
    radial-gradient(40% 50% at 55% 55%, rgb(20 60 42 / 0.9), transparent 70%),
    linear-gradient(160deg, #1d4a36, #0f2a1f 70%);
}
/* The hero already has soft colour fields; do not add hard discs behind the buttons. */
.gp-demo { position: absolute; inset: 0 0 auto 0; margin: 0; padding: 0.5rem 1rem; text-align: center; font-size: 0.8rem; background: rgb(0 0 0 / 0.35); }
.gp-hero-in { position: relative; width: min(100%, 64rem); margin: 0 auto; }
.gp-hero h1 { margin: 0 0 1rem; font-size: clamp(2.5rem, 7vw, 4.25rem); line-height: 1.04; font-weight: 600; }
.gp-lede { margin: 0 0 1.75rem; max-width: 26rem; font-size: 1.1rem; line-height: 1.5; }
.gp-actions { display: flex; flex-wrap: wrap; gap: 0.75rem; }
.gp-cta { background-color: var(--gp-green); color: #fff; }

.gp-section { padding: 4rem 1.5rem; }
.gp-wrap { width: min(100%, 64rem); margin: 0 auto; }
.gp-narrow { width: min(100%, 36rem); }
.gp-section h2 { margin: 0 0 1.25rem; font-size: clamp(1.75rem, 4vw, 2.25rem); font-weight: 600; }

/* Soft colour fields only — no hard discs. The glass bends these gradients after mount. */
.gp-take {
  background:
    radial-gradient(45% 55% at 85% 20%, rgb(196 98 61 / 0.30), transparent 65%),
    radial-gradient(45% 60% at 10% 80%, rgb(47 107 79 / 0.30), transparent 65%),
    var(--gp-sand);
}
.gp-tabs { margin-bottom: 1.25rem; max-width: 100%; }
.gp-card-wrap { max-width: 34rem; }
.gp-card { padding: 1.5rem; }
.gp-card-title { margin: 0 0 0.5rem; font-size: 1.2rem; font-weight: 600; }
.gp-card p { margin: 0 0 1rem; color: var(--gp-muted); line-height: 1.55; }
.gp-facts { margin: 0; padding: 0; list-style: none; display: grid; gap: 0.4rem; font-size: 0.95rem; }
.gp-facts li::before { content: ''; display: inline-block; width: 0.45rem; height: 0.45rem; margin-right: 0.6rem; border-radius: 50%; background: var(--gp-clay); }

.gp-give {
  background:
    radial-gradient(50% 60% at 20% 20%, rgb(224 168 109 / 0.35), transparent 65%),
    radial-gradient(50% 60% at 90% 90%, rgb(47 107 79 / 0.25), transparent 65%),
    var(--gp-cream);
}
.gp-sub { margin: -0.5rem 0 2rem; color: var(--gp-muted); }
.gp-controls { display: grid; gap: 1.75rem; }
.gp-presets { justify-self: start; }
/* Selected amount: a filled site-green pill. Works in the CSS fallback and once the glass is on
   (the items sit above the group's canvas, so this fill is not washed out). */
.gp-presets [data-glass-item][aria-pressed="true"],
.gp-preset-on {
  background-color: var(--gp-green);
  color: #fff;
}
/* The success swell scales the host; default origin is the centre, which walks the pill
   off the column by about 12px. Origin left keeps the visual edge with the heading and
   the amount group, and still lets the canvas bleed and the swell grow to the right. */
.gp-set { justify-self: start; transform-origin: left center; }
/* The success swell over-brightens a tinted fill (the green channel clips, and the pill goes mint).
   Dim only the glass canvas so the label stays white on the site green. CSS fallback is already .gp-cta. */
.gp-set[data-state="success"] canvas { filter: brightness(0.42); }
.gp-impact { margin: 1.75rem 0 0; font-size: 1.15rem; }

.gp-foot { padding: 1.5rem; text-align: center; font-size: 0.85rem; color: var(--gp-muted); background: var(--gp-cream); }
.gp-foot a { color: inherit; text-decoration: underline; }
</style>
