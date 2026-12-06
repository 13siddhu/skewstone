<script setup lang="ts">
import { api, ApiError } from '../../utils/api'
import type { Device, PageEditor } from '../../utils/page-editor'
import type { FieldIssue } from '#shared/issues'
import type { LiveCss } from '#shared/css/buffer'
import { can } from '#shared/roles'
import { canPublish as stateAllowsPublish } from '#shared/workflow'
import { blockIndexFromPath, describeIssues, issuesUnder } from '#shared/field-issues'
import { blockCatalog, blockLabel } from '../../utils/block-fields'
import CssEditor from '../css/CssEditor.vue'
import RenderedPage from '../preview/RenderedPage.vue'

const props = defineProps<{ editor: PageEditor }>()
const emit = defineEmits<{ submitted: [] }>()

const { user } = useSession()
const canCss = computed(() => !!user.value && can(user.value, 'page.edit'))
const canPublish = computed(() => !!user.value && can(user.value, 'page.edit') && stateAllowsPublish(props.editor.state))

function onCssSave(css: string) {
  const id = props.editor.selectedId
  if (id) props.editor.setBlockCss(id, css)
}

function onCssPreview(live: LiveCss | null) {
  props.editor.cssPreview = live
}

const assistant = useAssistant(() => props.editor)

const submitting = ref(false)
const submitError = ref('')
const submitIssues = ref<FieldIssue[]>([])
/** Set when the publish was stopped by checks: the person may publish anyway with a reason (Settings › Checks and code). */
const canPublishAnyway = ref(false)
const overrideReason = ref('')
// Problems from the submit check, plus any field the last save was turned down for.
const shownIssues = computed(() => [...props.editor.saveIssues, ...submitIssues.value])
const showMobileFields = ref(false)
const showMobileRail = ref(false)

const blockLabels = computed(() => Object.fromEntries(blockCatalog().map((item) => [item.type, item.label])))
const labelledIssues = computed(() =>
  describeIssues(submitIssues.value, {
    blockTypes: props.editor.doc.blocks.map((block) => block.type),
    blockLabels: blockLabels.value,
  }),
)

function issuePathFor(blockId: string): string {
  const index = props.editor.doc.blocks.findIndex((block) => block.id === blockId)
  return index >= 0 ? `blocks.${index}` : ''
}

function issuesForBlock(blockId: string): FieldIssue[] {
  const path = issuePathFor(blockId)
  return path ? issuesUnder(submitIssues.value, path) : []
}

function onSectionProps(value: Record<string, unknown>) {
  const id = props.editor.selectedId
  const block = props.editor.selected
  if (!id || !block) return
  const unset = Object.keys(block.props).filter((key) => !Object.prototype.hasOwnProperty.call(value, key))
  props.editor.updateProps(id, value, unset)
}

function focusIssue(issue: FieldIssue) {
  const index = blockIndexFromPath(issue.path)
  if (index == null) {
    props.editor.setInspectorTab('page')
    showMobileFields.value = true
    return
  }
  const block = props.editor.doc.blocks[index]
  if (block) props.editor.select(block.id)
  showMobileFields.value = true
  void nextTick(() => {
    const field = document.querySelector(`[data-field-path="${CSS.escape(issue.path)}"]`)
    const section = block ? document.querySelector(`[data-block-id="${CSS.escape(block.id)}"]`) : null
    ;(field ?? section)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

const saveLabel = computed(() => {
  switch (props.editor.saveStatus) {
    case 'saving':
      return 'Saving…'
    case 'offline':
      return "You're offline"
    case 'conflict':
      return 'Conflict'
    case 'error':
      return 'Not saved'
    default:
      return 'Saved'
  }
})

const devices: { value: Device; label: string; icon: 'desktop' | 'tablet' | 'phone' }[] = [
  { value: 'desktop', label: 'Desktop', icon: 'desktop' },
  { value: 'tablet', label: 'Tablet', icon: 'tablet' },
  { value: 'mobile', label: 'Mobile', icon: 'phone' },
]

function onKey(event: KeyboardEvent) {
  const meta = event.metaKey || event.ctrlKey
  if (!meta || event.key.toLowerCase() !== 'z') return
  const target = event.target as HTMLElement | null
  if (target && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
  event.preventDefault()
  if (event.shiftKey) props.editor.redo()
  else void props.editor.undo()
}

function onOnline() {
  props.editor.setOnline(true)
}
function onOffline() {
  props.editor.setOnline(false)
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  if (typeof navigator !== 'undefined' && !navigator.onLine) props.editor.setOnline(false)
  void assistant.refreshStatus()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('offline', onOffline)
  void props.editor.flush()
  props.editor.dispose()
})

async function submit(anyway = false) {
  if (anyway && overrideReason.value.trim().length < 5) {
    submitError.value = 'Say briefly why you are publishing anyway (at least 5 characters). It goes in the audit log.'
    return
  }
  submitError.value = ''
  submitIssues.value = []
  canPublishAnyway.value = false
  submitting.value = true
  try {
    if (!(await props.editor.flushAll())) {
      submitError.value = props.editor.conflict
        ? 'Sort out the conflict above before publishing, so the live site gets your latest changes.'
        : props.editor.held.length
          ? 'Fix the fields marked in red first. What you typed there is kept, but it is not saved until it is valid.'
          : 'Some changes are not saved yet, so they would not go live. Check your connection and try again.'
      return
    }
    await api(`/pages/${props.editor.pageId}/publish`, { method: 'POST', body: anyway ? { overrideReason: overrideReason.value.trim() } : {} })
    overrideReason.value = ''
    emit('submitted')
  } catch (error) {
    if (error instanceof ApiError) {
      submitError.value = error.message
      const fields = error.details.fields
      submitIssues.value = Array.isArray(fields) ? (fields as FieldIssue[]) : []
      canPublishAnyway.value = error.code === 'validation_failed' && submitIssues.value.length > 0
      if (submitIssues.value[0]) focusIssue(submitIssues.value[0]!)
    } else {
      submitError.value = 'Could not publish this page.'
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="sb-full flex min-h-0 min-w-0 flex-col">
    <header class="flex min-w-0 flex-wrap items-center gap-2 border-b border-gray-200 bg-white/90 px-3 py-2 backdrop-blur dark:border-gray-800 dark:bg-gray-900/90 sm:gap-3 sm:px-4">
      <NuxtLink to="/pages" class="grid size-8 shrink-0 place-items-center rounded-lg text-gray-500 no-underline hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white" aria-label="Back to pages" title="Back to pages"><UiIcon name="back" :size="18" /></NuxtLink>
      <h1 class="m-0 min-w-0 break-words text-base font-semibold tracking-tight text-gray-900 dark:text-white">{{ editor.title }}</h1>
      <BuilderStatusBadge :state="editor.state" :has-unpublished-changes="editor.hasUnpublishedChanges" />
      <span class="text-sm text-gray-500 dark:text-gray-400" data-testid="save-status">{{ saveLabel }}</span>
      <div class="flex w-full min-w-0 flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
        <div class="md:hidden"><FwbButton size="sm" color="light" data-testid="mobile-sections" @click="showMobileRail = true">Sections</FwbButton></div>
        <div v-if="editor.selected" class="lg:hidden"><FwbButton size="sm" color="light" data-testid="mobile-edit-fields" @click="showMobileFields = true">Edit fields</FwbButton></div>
        <UiSegmented :model-value="editor.device" label="Preview size" compact :options="devices" @update:model-value="editor.setDevice($event)" />
        <div class="inline-flex rounded-lg bg-gray-100 p-0.5 dark:bg-gray-800">
          <button type="button" class="grid size-7 place-items-center rounded-md text-gray-600 hover:bg-white hover:text-gray-900 disabled:opacity-40 disabled:hover:bg-transparent dark:text-gray-400 dark:hover:bg-gray-950 dark:hover:text-white" aria-label="Undo" title="Undo" :disabled="!editor.undoStack.length" @click="editor.undo()"><UiIcon name="back" :size="15" /></button>
          <button type="button" class="grid size-7 place-items-center rounded-md text-gray-600 hover:bg-white hover:text-gray-900 disabled:opacity-40 disabled:hover:bg-transparent dark:text-gray-400 dark:hover:bg-gray-950 dark:hover:text-white" aria-label="Redo" title="Redo" :disabled="!editor.redoStack.length" @click="editor.redo()"><UiIcon name="next" :size="15" /></button>
        </div>
        <slot name="actions" />
        <FwbButton v-if="canPublish" size="sm" :disabled="submitting" data-testid="publish-page" @click="submit()">
          {{ submitting ? 'Publishing…' : 'Publish' }}
        </FwbButton>
      </div>
    </header>
    <div v-if="submitError || editor.error || labelledIssues.length" class="border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-950 dark:border-red-900 dark:bg-red-950 dark:text-red-50" data-testid="submit-issues">
      <p class="m-0 font-medium">{{ submitError || editor.error || 'Fix these before publishing.' }}</p>
      <ul v-if="labelledIssues.length" class="mt-2 mb-0 list-disc space-y-2 pl-5">
        <li v-for="(item, i) in labelledIssues" :key="`${item.issue.path}-${i}`">
          <button type="button" class="text-left underline decoration-red-400 underline-offset-2 hover:decoration-red-700" @click="focusIssue(item.issue)">
            <span class="font-medium">{{ item.title }}.</span> {{ item.message }}
          </button>
        </li>
      </ul>
      <form v-if="canPublishAnyway && canPublish" class="mt-3 flex flex-wrap items-center gap-2" data-testid="publish-anyway" @submit.prevent="submit(true)">
        <label for="override-reason" class="text-sm font-medium">Publish anyway?</label>
        <input id="override-reason" v-model="overrideReason" type="text" maxlength="500" class="min-w-0 flex-1 rounded-lg border border-red-300 bg-white px-2 py-1 text-sm text-gray-900 dark:border-red-800 dark:bg-gray-900 dark:text-white" placeholder="Why, for the audit log (for example: heading order is intentional)" />
        <FwbButton size="sm" color="red" type="submit" :disabled="submitting">Publish anyway</FwbButton>
      </form>
    </div>
    <div
      v-if="showMobileFields && editor.selected"
      class="max-h-[50vh] overflow-y-auto border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 lg:hidden"
      data-testid="mobile-section-fields"
    >
      <div class="mb-3 flex items-center justify-between gap-3">
        <p class="m-0 text-sm font-semibold text-gray-900 dark:text-gray-100">{{ blockLabel(editor.selected.type) }}</p>
        <button type="button" class="text-sm text-gray-600 dark:text-gray-400 hover:underline" @click="showMobileFields = false">Close</button>
      </div>
      <EditorSectionFields
        :type="editor.selected.type"
        :model-value="editor.selected.props"
        :issues="issuesForBlock(editor.selected.id)"
        :base-path="`${issuePathFor(editor.selected.id)}.props`"
        @update:model-value="onSectionProps"
        @remove="editor.removeSection(editor.selected.id)"
      />
      <details v-if="canCss" class="mt-6 border-t border-gray-200 pt-4 dark:border-gray-700" data-testid="custom-css">
        <summary class="cursor-pointer text-sm font-medium text-gray-900 dark:text-gray-100">Custom CSS</summary>
        <CssEditor class="mt-3" scope="section" :section-id="editor.selected.id" :saved="editor.selected.css ?? ''" @save="onCssSave" @preview="onCssPreview">
          <template #preview>
            <RenderedPage
              :doc="editor.doc"
              :device="editor.device"
              :page-id="editor.pageId"
              :path="editor.path"
              :selected-id="editor.selectedId"
              :live-css="editor.cssPreview"
              @select="(id) => editor.select(id)"
            />
          </template>
        </CssEditor>
      </details>
    </div>
    <div v-if="editor.offline" class="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-950">
      You're offline. Your changes will save when you're back.
    </div>
    <EditorConflictBanner v-if="editor.conflict" :editor="editor" />
    <div class="relative flex min-h-0 min-w-0 flex-1">
      <div v-if="showMobileRail" class="fixed inset-0 z-30 bg-black/40 md:hidden" data-testid="mobile-rail-backdrop" @click="showMobileRail = false" />
      <EditorLeftRail v-if="showMobileRail" :editor="editor" :assistant="assistant" overlay @close="showMobileRail = false" />
      <EditorLeftRail class="max-md:hidden" :editor="editor" :assistant="assistant" />
      <EditorCanvas :editor="editor" :issues="shownIssues" />
      <EditorInspectorPanel :editor="editor" :issues="shownIssues" />
    </div>
  </div>
</template>
