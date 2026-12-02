import { describe, expect, it } from 'vitest'
import { RULE_PRESETS } from '../shared/agent/presets'
import {
  decideChange,
  globMatches,
  normaliseRules,
  stagingDenial,
  type AgentRule,
  type PartFacts,
  type PartTarget,
} from '../shared/agent/rules'

const page: PartTarget = { type: 'page', id: 'pg_1', path: '/privacy', template: 'legal', label: 'Privacy' }
const menu: PartTarget = { type: 'site_part', id: 'sp_1', partKind: 'menu', label: 'Menu' }
const stats = { sectionsTouched: 1, wordsChanged: 5, linksAdded: 0, linksRemoved: 0, newLinkDomains: [] as string[] }
const facts = (over: Partial<PartFacts> = {}): PartFacts => ({ target: page, actions: ['edit_text'], stats, ...over })
const rules = (...r: unknown[]): AgentRule[] => {
  const n = normaliseRules(r)
  if (!n.ok) throw new Error(n.message)
  return n.rules
}
const input = (r: AgentRule[]) => ({ rules: r })

// A token acts as its owner. The only thing that narrows it is a deny rule (ADR 0005, amended 2 Dec 2026).
describe('rule decisions: deny or publish, nothing between', () => {
  it('publishes when there are no rules: access is the owner\'s access', () => {
    const d = decideChange([facts()], input([]))
    expect(d.outcome).toBe('publish')
    expect(d.ruleIds).toEqual([])
  })

  it('publishes anything no deny rule covers, whatever it touches', () => {
    const d = decideChange(
      [facts({ actions: ['edit_css'] }), facts({ target: menu, actions: ['edit_menu'] }), facts({ actions: ['add_link'], stats: { ...stats, linksAdded: 40, wordsChanged: 5000, newLinkDomains: ['anywhere.example'] } })],
      input(rules({ label: 'No footer', actions: ['edit_footer'], result: 'deny' })),
    )
    expect(d.outcome).toBe('publish')
  })

  it('refuses when a deny rule covers the action and the target, and says which', () => {
    const r = rules({ label: 'Never the menu', actions: '*', targets: { siteParts: ['menu'] }, result: 'deny' })
    const d = decideChange([facts({ target: menu, actions: ['edit_menu'] })], input(r))
    expect(d.outcome).toBe('deny')
    expect(d.reasons[0]).toMatch(/Never the menu/)
    expect(d.ruleIds).toEqual(['r1'])
    expect(stagingDenial(r, 'edit_menu', menu)?.label).toBe('Never the menu')
    expect(stagingDenial(r, 'edit_text', page)).toBeNull()
  })

  it('does not partially publish: one denied part refuses the whole change', () => {
    const r = rules({ label: 'Not the menu', actions: '*', targets: { siteParts: ['menu'] }, result: 'deny' })
    const d = decideChange([facts(), facts({ target: menu, actions: ['edit_menu'] })], input(r))
    expect(d.outcome).toBe('deny')
    expect(d.parts.map((p) => p.outcome)).toEqual(['publish', 'deny'])
  })

  it('ignores old publish and review rules: they parse, are dropped when saved, and decide nothing', () => {
    const old = [
      { label: 'Old publish', actions: ['edit_text'], result: 'publish', limits: { maxWords: 1 } },
      { label: 'Old review', actions: '*', result: 'review' },
    ]
    expect(normaliseRules(old)).toMatchObject({ ok: true, rules: [] })
    const d = decideChange([facts()], input([]))
    expect(d.outcome).toBe('publish')
  })

  it('lets a deny rule refuse custom CSS before a draft is written', () => {
    const r = rules({ label: 'No CSS', actions: ['edit_css'], result: 'deny' })
    expect(decideChange([facts({ actions: ['edit_css'] })], input(r)).outcome).toBe('deny')
    expect(stagingDenial(r, 'edit_css', page)?.label).toBe('No CSS')
    const star = rules({ label: 'Nothing', actions: '*', result: 'deny' })
    expect(stagingDenial(star, 'edit_css', page)?.label).toBe('Nothing')
  })

  it('an empty change has nothing to publish', () => {
    const d = decideChange([], input([]))
    expect(d.reasons[0]).toMatch(/no parts/)
  })

  it('presets only ever narrow: every rule is a deny rule', () => {
    for (const preset of RULE_PRESETS) {
      expect(normaliseRules(preset.rules).ok, preset.key).toBe(true)
      for (const rule of preset.rules) expect(rule.result, preset.key).toBe('deny')
    }
  })
})

describe('rule shapes', () => {
  it('matches globs', () => {
    expect(globMatches('/legal/*', '/legal/privacy')).toBe(true)
    expect(globMatches('/legal/*', '/legal')).toBe(false)
    expect(globMatches('/privacy', '/privacy')).toBe(true)
    expect(globMatches('/privacy', '/privacy/x')).toBe(false)
  })

  it('numbers rules, keeps given ids, and rejects nonsense', () => {
    expect(rules({ label: 'a', actions: '*', result: 'deny' }, { label: 'b', id: 'mine', actions: ['edit_text'], result: 'deny' }).map((r) => r.id)).toEqual(['r1', 'mine'])
    expect(normaliseRules([{ label: 'a', actions: ['delete_everything'], result: 'deny' }]).ok).toBe(false)
    expect(normaliseRules([{ label: 'a', actions: '*', result: 'deny', extra: 1 }]).ok).toBe(false)
    expect(normaliseRules([{ label: 'a', id: 'x', actions: '*', result: 'deny' }, { label: 'b', id: 'x', actions: '*', result: 'deny' }]).ok).toBe(false)
    expect(normaliseRules([{ label: 'a', actions: '*', targets: { pagePaths: ['privacy'] }, result: 'deny' }]).ok).toBe(false)
  })

  it('has no never-list: nothing in the rule module closes a section or a prop to an agent', async () => {
    const mod = (await import('../shared/agent/rules')) as Record<string, unknown>
    for (const gone of ['NEVER_BLOCK_TYPES', 'NEVER_PROP_KEYS', 'isNeverBlockType']) expect(mod[gone], gone).toBeUndefined()
  })
})
