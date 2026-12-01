// Page workflow states. Defined once here and in docs/13-data-model.md#page-workflow-states.

export const WORKFLOW_STATES = ['draft', 'in_review', 'approved', 'published', 'unpublished'] as const
export type WorkflowState = (typeof WORKFLOW_STATES)[number]

export const REVIEW_STATES = ['pending', 'sent_back', 'withdrawn', 'approved', 'published', 'failed'] as const
export type ReviewState = (typeof REVIEW_STATES)[number]

// Since 2 Dec 2026 a "review" row is only the record of one publish: created already approved, then published or
// failed. 'pending', 'sent_back' and 'withdrawn' are kept for old rows (migration 0008 closed any that were waiting).

/** Plain words for the GUI (docs/04-gui.md#glossary). */
export const STATE_LABELS: Record<WorkflowState, string> = {
  draft: 'Draft',
  /** Old rows only (migration 0008 moved them back); nothing waits for approval any more. */
  in_review: 'Draft',
  approved: 'Publishing',
  published: 'Live',
  unpublished: 'Offline',
}

/** Where a page rests when it is not being published: live, offline, or draft. */
export function restingState(opts: { publishedVersionId: string | null; wasUnpublished: boolean }): WorkflowState {
  if (opts.publishedVersionId) return 'published'
  if (opts.wasUnpublished) return 'unpublished'
  return 'draft'
}

/** Anything not already being published can be published by whoever can edit it. */
export function canPublish(state: WorkflowState): boolean {
  return state !== 'approved'
}

/** Status shown next to a page title. Live pages with a newer draft say so. */
export function statusLabel(state: WorkflowState, hasUnpublishedChanges = false): string {
  if (state === 'published' && hasUnpublishedChanges) return 'Live, with changes'
  return STATE_LABELS[state]
}
