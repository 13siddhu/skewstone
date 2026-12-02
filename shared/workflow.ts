// Page workflow states. Defined once here and in docs/13-data-model.md#page-workflow-states.

export const WORKFLOW_STATES = ['draft', 'in_review', 'approved', 'published', 'unpublished'] as const
export type WorkflowState = (typeof WORKFLOW_STATES)[number]

export const REVIEW_STATES = ['pending', 'sent_back', 'withdrawn', 'approved', 'published', 'failed'] as const
export type ReviewState = (typeof REVIEW_STATES)[number]

/** Plain words for publish records (the reviews table now records a publish, not a two-person review). */
export const REVIEW_STATE_LABELS: Record<ReviewState, string> = {
  pending: 'Withdrawn',
  sent_back: 'Sent back',
  withdrawn: 'Withdrawn',
  approved: 'Publishing',
  published: 'Live',
  failed: 'Failed to publish',
}


/** Plain words for the GUI (docs/04-gui.md#glossary). */
export const STATE_LABELS: Record<WorkflowState, string> = {
  draft: 'Draft',
  in_review: 'Draft',
  approved: 'Publishing',
  published: 'Live',
  unpublished: 'Offline',
}

/** Where a page returns to when a review is sent back or withdrawn. */
export function restingState(opts: { publishedVersionId: string | null; wasUnpublished: boolean }): WorkflowState {
  if (opts.publishedVersionId) return 'published'
  if (opts.wasUnpublished) return 'unpublished'
  return 'draft'
}

/** True when a Publish click is allowed (not while a publish job is already in flight). Leftover in_review rows are treated as drafts. */
export function canPublish(state: WorkflowState): boolean {
  return state === 'draft' || state === 'published' || state === 'unpublished' || state === 'in_review'
}

/** @deprecated Use canPublish. Kept so older UI code compiles while the submit buttons are renamed. */
export function canSubmit(state: WorkflowState): boolean {
  return canPublish(state)
}

/** Status shown next to a page title. Live pages with a newer draft say so. */
export function statusLabel(state: WorkflowState, hasUnpublishedChanges = false): string {
  if (state === 'published' && hasUnpublishedChanges) return 'Live, with changes'
  return STATE_LABELS[state]
}
