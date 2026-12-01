// What an agent change does, in facts: the actions it takes, what it touches, and warnings for the person.
// No database, no clock, no network. See docs/agent-gateway.md.
//
// There is no permission logic here (Spencer, 2 Dec 2026, 03:08 BKK): "a token or user session does a user lookup and
// if that users has permissions to do something then they can." A token is its owner; whether it may edit or publish
// is the owner's role through the same can() and the same publish functions the builder uses. Token publish/deny
// rules, presets and always-allow were removed the same day.
import type { SitePartKind } from '../site-parts'

export const AGENT_ACTIONS = ['edit_text', 'remove_link', 'add_link', 'edit_sections', 'edit_css', 'edit_page_details', 'create_page', 'edit_menu', 'edit_banner', 'edit_footer', 'edit_header', 'undo_change'] as const
export type AgentAction = (typeof AGENT_ACTIONS)[number]

/** Plain words for each action, shown to the owner and to the AI (docs, the change screens, `get_site`). */
export const ACTION_LABELS: Record<AgentAction, string> = {
  edit_text: 'Change words in existing text (no links added or removed, no sections added or removed)',
  remove_link: 'Take links out (the words stay, or the button or menu item goes)',
  add_link: 'Add a link, or point an existing link somewhere new',
  edit_sections: 'Add, remove, move or change sections (anything beyond plain text)',
  edit_css: 'Change custom CSS on a section.',
  edit_page_details: 'Change a page title, address or search settings',
  create_page: 'Create a new page',
  edit_menu: 'Add, remove or rename menu items',
  edit_banner: 'Change the site-wide banner',
  edit_footer: 'Change the footer: its words, contact details, social links, tagline, layout, links menu, legal menu and charity number (not its colours or logo)',
  edit_header: 'Change the header: the small utility link, whether it sits see-through over the hero, and the heart on the existing Donate button (not that button\'s words or target, and not colours or the logo)',
  undo_change: 'Undo a change this token made earlier',
}

/** Sections an agent may never add, change, move or remove, even as a draft. They hold donation forms. */
export const NEVER_BLOCK_TYPES = ['DonationEmbed', 'Embed'] as const
/** Props that bind a section to a form, an embed, a data source, or badge HTML. Agents may not set or change them. */
export const NEVER_PROP_KEYS = ['embed', 'source', 'campaignId', 'badgeHtml'] as const
/** Sections that show or ask for money. A change to one carries a warning for the person. */
export const MONEY_BLOCK_TYPES = ['ImpactTiers', 'DonationProgress', 'MatchBanner', 'MatchThermometer'] as const

export const isNeverBlockType = (type: string) => (NEVER_BLOCK_TYPES as readonly string[]).includes(type)
export const isMoneyBlockType = (type: string) => (MONEY_BLOCK_TYPES as readonly string[]).includes(type)

export type PartTarget =
  | { type: 'page'; id: string; path: string; template: string; label: string; holdsMoney: boolean }
  | { type: 'site_part'; id: string; partKind: SitePartKind; label: string }

/** Things the person should know before publishing. Only checks_failing stops a publish (the same checks as the builder). */
export type FloorFlag = 'money_section_touched' | 'foreign_draft' | 'checks_failing'

export const FLOOR_MESSAGES: Record<FloorFlag, string> = {
  money_section_touched: 'It touches a money section (gift amounts, progress, match or countdown). Check the amounts with the person before publishing.',
  foreign_draft: 'The page or part has unpublished changes that are not from this change (a person is working on it, it has never been published, or it changed since the agent edited it). Publishing would publish that too.',
  checks_failing: 'The checks that every publish must pass are failing.',
}

export interface PartStats {
  sectionsTouched: number
  wordsChanged: number
  linksAdded: number
  linksRemoved: number
  /** Where added links go: a domain, "(this site)", "mailto" or "tel". */
  newLinkDomains: string[]
}

export interface PartFacts {
  target: PartTarget
  actions: AgentAction[]
  stats: PartStats
  floor: FloorFlag[]
}
