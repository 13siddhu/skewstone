// Built-in themes: a named design layer that sits between the base styles and the site's own CSS.
// brand.theme picks one. The site's customCss still loads after it, so a site can adjust any theme.

export const THEME_KEYS = ['default', 'showcase'] as const
export type ThemeKey = (typeof THEME_KEYS)[number]

export const THEMES: Record<ThemeKey, { label: string; description: string }> = {
  default: { label: 'Default', description: 'The standard Skewstone look.' },
  showcase: {
    label: 'Showcase',
    description: 'Editorial and warm: bigger type, calm section bands, large serif numbers, image cards with soft shadows, a framed text-and-image photo and an accordion FAQ. The look of showcase.skewstone.com.',
  },
}

/** The showcase layer, formerly scripts/showcase/design/site.css used as customCss. Plugin rules are scoped to their own sections. */
const SHOWCASE_CSS = `:root{
  --fs-body:18px;--lh-body:1.65;
  --fs-display:clamp(40px,8.2vw,78px);
  --fs-h2:clamp(30px,4.6vw,46px);
  --fs-h3:clamp(21px,2.4vw,26px);
  --section-y:clamp(60px,8vw,108px);
  --radius-card:22px;--radius-media:18px;--radius-tile:16px;
  --shadow-card:0 1px 2px color-mix(in srgb,var(--ink) 8%,transparent),0 18px 40px -20px color-mix(in srgb,var(--ink) 30%,transparent);
  --shadow-raised:0 2px 4px color-mix(in srgb,var(--ink) 8%,transparent),0 26px 56px -22px color-mix(in srgb,var(--ink) 40%,transparent);
}
body{-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
h1,h2,h3,h4{letter-spacing:-.018em;text-wrap:balance}
p,li{text-wrap:pretty}
.section h2,.prose h2{line-height:1.08;margin:0 0 1.35rem}
.prose{max-width:60ch}
.section .prose p{color:color-mix(in srgb,var(--ink) 88%,var(--paper))}

/* Banner and header */
.banner{background:var(--ink);color:color-mix(in srgb,var(--paper) 86%,transparent);font-size:.82rem;letter-spacing:.015em;padding:.5rem var(--space)}
.banner-info a{color:var(--highlight);font-weight:600}
.nav > a,.nav > details > summary{font-size:15px;font-weight:600;letter-spacing:.005em}
.cta-btn:has(.ico-heart){box-shadow:0 10px 24px -10px color-mix(in srgb,var(--accent) 70%,transparent)}

/* Hero */
.hero{min-height:min(68vh,36rem)}
.hero::after{background:linear-gradient(90deg,color-mix(in srgb,var(--ink) 74%,transparent) 0%,color-mix(in srgb,var(--ink) 40%,transparent) 44%,color-mix(in srgb,var(--ink) 0%,transparent) 78%),linear-gradient(to top,color-mix(in srgb,var(--ink) 58%,transparent),color-mix(in srgb,var(--ink) 0%,transparent) 46%),linear-gradient(to bottom,color-mix(in srgb,var(--ink) 56%,transparent),color-mix(in srgb,var(--ink) 0%,transparent) 26%)}
.hero-inner{margin-bottom:clamp(44px,12vh,112px)}
.hero h1{max-width:13ch;font-size:var(--fs-display);line-height:1.02;letter-spacing:-.022em;margin:0 0 1rem;text-shadow:0 2px 28px color-mix(in srgb,var(--ink) 35%,transparent)}
.hero p{max-width:34ch;font-size:clamp(18px,2.1vw,22px);line-height:1.5;color:#fff7ea;margin:0 0 1.85rem}
.hero .btn{min-height:56px;padding-inline:2.1rem;font-size:1.05rem}

/* Section rhythm: one calm band tone instead of the default gradient */
.bg-warm{background:var(--band)}
.bg-card{background:var(--surface)}
section[data-sb-plugin] h2{font-size:var(--fs-h2);line-height:1.08;margin:0 0 1.5rem}

/* Stats */
.stats{gap:0;grid-template-columns:repeat(3,1fr);margin-top:.5rem}
.stats > div{background:transparent;border:0;box-shadow:none;border-radius:0;padding:1.5rem 1rem;text-align:center}
.stats > div + div{border-left:1px solid var(--line)}
.stat-value{font-family:var(--font-serif,inherit);font-size:clamp(40px,7vw,76px);font-weight:700;line-height:1;color:var(--accent);margin-bottom:.5rem;letter-spacing:-.02em}
.stat-label{display:block;font-size:.98rem;max-width:16ch;margin-inline:auto;line-height:1.4}
.section:has(.stats) h2{text-align:center;font-size:clamp(24px,3.2vw,32px)}

/* Cards */
.cards{gap:clamp(18px,2.4vw,32px)}
.card{display:flex;flex-direction:column;transition:transform .3s,box-shadow .3s}
.card:hover{transform:translateY(-4px);box-shadow:var(--shadow-raised)}
.card picture{display:block;aspect-ratio:3/2;overflow:hidden}
.card img{display:block;width:100%;height:100%;object-fit:cover;transition:transform .7s}
.card:hover img{transform:scale(1.04)}
.card-body{display:flex;flex-direction:column;gap:.55rem;flex:1;padding:clamp(22px,2.4vw,30px)}
.card-body h3{margin:0;font-size:var(--fs-h3)}
.card-body p{margin:0 0 .85rem;color:var(--muted);line-height:1.55}
.card .btn{margin-top:auto;align-self:flex-start;min-height:0;padding:.15rem 0;background:none;color:var(--accent);border-radius:0;box-shadow:none;border-bottom:2px solid color-mix(in srgb,var(--accent) 35%,transparent)}
.card .btn::after{content:"\\2192";margin-left:.5rem;transition:transform .2s}
.card .btn:hover{background:none;color:var(--accent-strong);transform:none;border-bottom-color:var(--accent)}
.card .btn:hover::after{transform:translateX(4px)}

/* Text and image */
.split{gap:clamp(32px,6vw,92px)}
.split-copy p:first-of-type{font-size:1.2em;line-height:1.5;color:var(--ink)}
.split picture{position:relative;display:block;isolation:isolate}
.split picture::before{content:"";position:absolute;right:-14px;bottom:-14px;width:62%;height:62%;border-radius:var(--radius-card);background:color-mix(in srgb,var(--highlight) 42%,var(--paper));z-index:-1}
.split-image-left picture::before{right:auto;left:-14px}
.split img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:var(--radius-card);box-shadow:var(--shadow-raised)}

/* Gallery */
.gallery{grid-template-columns:1fr 1fr;gap:clamp(8px,1.4vw,16px)}
.gallery picture{display:block;overflow:hidden;aspect-ratio:1;border-radius:var(--radius-media)}
.gallery img{display:block;width:100%;height:100%;object-fit:cover;border-radius:0;transition:transform .7s}
.gallery picture:hover img{transform:scale(1.05)}
@media (max-width:1023px){.gallery:has(> :nth-child(3):last-child) > :first-child{grid-column:1/-1;aspect-ratio:16/10}}
@media (min-width:1024px){.gallery{grid-template-columns:repeat(3,1fr)}.gallery:has(> :nth-child(4):last-child){grid-template-columns:repeat(4,1fr)}}

/* Quote and before and after */
.eyebrow{color:var(--accent-strong);font-size:.8rem;letter-spacing:.14em;margin-bottom:.85rem}
.before-after{gap:clamp(14px,2vw,24px);margin:2rem 0}
.before-after picture{display:block;overflow:hidden;border-radius:var(--radius-card);aspect-ratio:4/3;box-shadow:var(--shadow-card)}
.before-after img{display:block;width:100%;height:100%;object-fit:cover;border-radius:0}
.before-after figcaption{font-size:.88rem;margin-top:.7rem}
.quote{border-left:0;position:relative;padding:2.4rem 0 0;font-family:var(--font-serif,inherit);font-weight:600;font-size:clamp(24px,3.4vw,38px);line-height:1.2;max-width:30ch;color:var(--ink)}
.quote::before{content:"\\201C";position:absolute;top:-.35rem;left:-.04em;font-size:4.5rem;line-height:1;color:var(--decor)}
.quote footer{font-family:system-ui,sans-serif;font-size:.95rem;font-weight:600;letter-spacing:.02em}

/* FAQ */
.faq{max-width:52rem;gap:.8rem}
.faq details{padding:0;transition:box-shadow .2s,border-color .2s}
.faq details[open]{border-color:color-mix(in srgb,var(--accent) 40%,var(--line));box-shadow:var(--shadow-card)}
.faq summary{display:flex;justify-content:space-between;align-items:center;gap:1rem;list-style:none;padding:1.15rem 1.4rem;font-size:1.05rem;font-weight:700}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";flex:none;font-size:1.6rem;line-height:1;font-weight:400;color:var(--accent);transition:transform .2s}
.faq details[open] summary::after{transform:rotate(45deg)}
.faq details > .prose{padding:0 1.4rem 1.3rem;max-width:none}
.faq details > .prose p{margin:0}

/* Call to action band */
.cta-band{position:relative;overflow:hidden;padding:clamp(72px,10vw,132px) 0}
.cta-band.tone-accent{background:radial-gradient(90% 120% at 88% 0%,color-mix(in srgb,var(--highlight) 36%,var(--accent)) 0%,transparent 58%),linear-gradient(160deg,var(--accent),var(--accent-strong))}
.cta-band h2{max-width:18ch;margin:0 auto 1rem;font-size:clamp(32px,6vw,58px);line-height:1.05;text-wrap:balance}
.cta-band p{max-width:44ch;margin:0 auto 2rem;line-height:1.55}
.cta-band .btn{min-height:58px;padding-inline:2.2rem;font-size:1.05rem}

/* Footer */
.site-footer-cols::before{height:4px}
.ft-wrap{padding:clamp(48px,6vw,80px) 0 1.75rem}
.ft-tag{font-family:var(--font-serif,inherit);font-size:clamp(22px,2.6vw,30px);font-weight:600;line-height:1.2;letter-spacing:-.01em}
.ft-links a{font-weight:600}

/* Give page plugin tweaks (plugin sheets load after this one, so selectors are specific) */
section.gift-tiers .gift-wrap ul{gap:clamp(16px,2vw,28px)}
section.gift-tiers .gift-wrap li{position:relative;padding:1.6rem 1.6rem 1.7rem;background:var(--surface);transition:transform .25s,box-shadow .25s}
section.gift-tiers .gift-wrap li:hover{transform:translateY(-3px)}
section.gift-tiers .gift-wrap li:first-child::before{position:absolute;top:1.1rem;right:1.1rem;margin:0}
section.gift-tiers .gift-tier-amount{font-family:var(--font-serif,inherit);font-weight:700;font-size:clamp(44px,6vw,64px);margin-bottom:.35rem}
section.gift-tiers .gift-wrap h3{font-size:1.25rem}
section.match-block .match-layout{align-items:center;gap:clamp(24px,5vw,72px);padding:clamp(24px,4vw,48px);background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-card);box-shadow:var(--shadow-card)}
section.match-block .match-svg{height:clamp(220px,28vw,300px)}
section.match-block .match-stats{gap:0;align-content:center}
section.match-block .match-percent{order:-1;font-family:var(--font-serif,inherit);font-size:clamp(72px,10vw,128px);font-weight:700;color:var(--accent);margin:0 0 1.25rem;line-height:.95}
section.match-block .match-percent{letter-spacing:-.05em}
section.match-block .match-percent span{color:inherit}
section.match-block .match-percent::after{content:" of the goal";font-family:system-ui,sans-serif;font-size:clamp(16px,1.6vw,20px);font-weight:600;letter-spacing:0;color:var(--muted)}
section.match-block .match-stat{background:transparent;border:0;border-radius:0;padding:.25rem 1rem .25rem 0}
section.match-block .match-stat + .match-stat{border-left:1px solid var(--line);padding-left:1.25rem}
section.match-block .match-label{font-size:.78rem;letter-spacing:.1em;text-transform:uppercase}
section.match-block .match-value,section.match-block .match-raised-amt,section.match-block .match-matched-amt{font-family:var(--font-serif,inherit);font-size:clamp(24px,3vw,34px);font-weight:700}

/* Small screens */
@media (max-width:560px){
  section.match-block .match-layout{gap:18px;padding:22px 18px}
  section.match-block .match-label{font-size:.72rem;letter-spacing:.04em}
  section.match-block .match-stat{padding-right:.5rem}
  section.match-block .match-stat + .match-stat{padding-left:.7rem}
}
@media (max-width:700px){
  .hero{min-height:min(56svh,26rem)}
  .hero::after{background:linear-gradient(to top,color-mix(in srgb,var(--ink) 82%,transparent) 0%,color-mix(in srgb,var(--ink) 48%,transparent) 42%,color-mix(in srgb,var(--ink) 0%,transparent) 72%),linear-gradient(to bottom,color-mix(in srgb,var(--ink) 48%,transparent),color-mix(in srgb,var(--ink) 0%,transparent) 24%)}
  .hero-inner{margin-bottom:2.25rem}
  .hero .btn{width:100%}
  .stats > div{padding:1rem .25rem}
  .stat-label{font-size:.82rem}
  .card picture{aspect-ratio:16/10}
  .split picture::before{right:-8px;bottom:-8px}
  .split-image-left picture::before{left:-8px}
  .cta-band .btn{width:100%}
}
`

const THEME_CSS: Record<ThemeKey, string> = { default: '', showcase: SHOWCASE_CSS }

export function isThemeKey(value: unknown): value is ThemeKey {
  return typeof value === 'string' && (THEME_KEYS as readonly string[]).includes(value)
}

/** The CSS a theme adds. Unknown names add nothing. */
export function themeLayerCss(theme: string | null | undefined): string {
  return isThemeKey(theme) ? THEME_CSS[theme] : ''
}
