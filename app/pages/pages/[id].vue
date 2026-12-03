<script setup lang="ts">
import { api, ApiError } from '../../utils/api'
import { PageEditor, type EditorSnapshot, type OpsResult } from '../../utils/page-editor'
import type { PageDoc } from '#shared/page'
import type { WorkflowState } from '#shared/workflow'
import type { TemplateRules } from '#shared/templates'
import type { PageMeta } from '#shared/ops'
import { setComponentDefaults, setPluginCatalog, type PluginCatalogBlock } from '../../utils/block-fields'
import { can } from '#shared/roles'

definePageMeta({ layout: 'builder' })

interface PagePayload {
  page: {
    id: string
    title: string
    path: string
    slug: string
    parentId: string | null
    template: string
    workflowState: WorkflowState
    publishedVersionId: string | null
    draftVersionId: string | null
    isSystem: boolean
  }
  doc: PageDoc
  revision: number
  template: { key: string; label: string; rules: TemplateRules | null }
}

const route = useRoute()
const { user } = useSession()
// Preview links (G12): whoever can edit the page. The API checks again.
const canShare = computed(() => !!user.value && can({ role: user.value.role, isOperator: user.value.isOperator ?? false }, 'preview.share'))
const editor = shallowRef<PageEditor | null>(null)
const error = ref('')
const catalogWarning = ref('')
const loading = ref(true)
const facts = ref<{ workflowState: WorkflowState; publishedVersionId: string | null; isSystem: boolean } | null>(null)

const editorApi = {
  applyOps: (pageId: string, baseRevision: number, ops: Parameters<PageEditor['queue']>[0]) =>
    api<OpsResult>(`/pages/${pageId}/ops`, { method: 'POST', body: { baseRevision, ops } }),
  undo: (pageId: string, opId: string) => api<OpsResult>(`/pages/${pageId}/undo`, { method: 'POST', body: { opId } }),
}

function snapshotOf(data: PagePayload): EditorSnapshot {
  return {
    pageId: data.page.id,
    title: data.page.title,
    path: data.page.path,
    templateKey: data.template.key,
    templateLabel: data.template.label,
    state: data.page.workflowState,
    hasUnpublishedChanges: Boolean(data.page.publishedVersionId && data.page.draftVersionId !== data.page.publishedVersionId),
    doc: data.doc,
    revision: data.revision,
    meta: { slug: data.page.slug, parentId: data.page.parentId } satisfies PageMeta,
    rules: data.template.rules,
  }
}

async function load() {
  loading.value = true
  error.value = ''
  editor.value?.dispose()
  editor.value = null
  try {
    const [data, catalog] = await Promise.all([
      api<PagePayload>(`/pages/${route.params.id}`),
      api<{ blocks: PluginCatalogBlock[]; defaults?: Record<string, Record<string, unknown>> }>('/plugins/catalog').catch(() => null),
    ])
    if (catalog) {
      setPluginCatalog(catalog.blocks)
      setComponentDefaults(catalog.defaults)
      catalogWarning.value = ''
    } else catalogWarning.value = 'Plugin sections could not be loaded.'
    facts.value = { workflowState: data.page.workflowState, publishedVersionId: data.page.publishedVersionId, isSystem: Boolean(data.page.isSystem) }
    const instance = new PageEditor(editorApi, snapshotOf(data), { storage: window.localStorage })
    // On a phone, show the page as a phone sees it rather than a desktop page scaled to a quarter.
    if (window.innerWidth < 768) instance.setDevice('mobile')
    editor.value = reactive(instance) as PageEditor
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : "That page couldn't be opened."
  } finally {
    loading.value = false
  }
}

watch(() => route.params.id, load, { immediate: true })

onBeforeUnmount(() => {
  editor.value?.dispose()
})
</script>

<template>
  <div>
    <p v-if="loading" class="p-8 text-gray-500 dark:text-gray-400">Opening the page…</p>
    <FwbAlert v-else-if="error" type="danger" class="m-6">{{ error }}</FwbAlert>
    <template v-else-if="editor">
      <FwbAlert v-if="catalogWarning" type="danger" class="m-6">{{ catalogWarning }}</FwbAlert>
      <EditorWorkspace :editor="editor" @submitted="load">
        <template #actions>
          <PreviewShareLinks v-if="facts && canShare" subject-type="page" :subject-id="editor.pageId" :title="editor.title" />
          <EditorPageActions v-if="facts" :page-id="editor.pageId" :title="editor.title" :page="facts" @changed="load" />
        </template>
      </EditorWorkspace>
    </template>
  </div>
</template>
