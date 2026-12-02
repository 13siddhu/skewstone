<script setup lang="ts">
// Take offline and Delete for one page. Both ask first (a plain confirm, no approval). Delete moves the page to the
// bin, where it can be restored (/pages/bin). The API decides whether a page may be deleted (offline, not a system
// page, nothing inside it, nothing linking to it) and says why in plain words.
import { api, ApiError, waitForJob } from '../../utils/api'
import { pageActions, type PageActionFacts } from '../../utils/page-actions'

const props = defineProps<{ pageId: string; title: string; page: PageActionFacts }>()
const emit = defineEmits<{ changed: [] }>()

const { user } = useSession()
const actions = computed(() => pageActions(user.value, props.page))
const confirming = ref<'offline' | 'delete' | null>(null)
const busy = ref(false)
const error = ref('')

async function takeOffline() {
  busy.value = true
  error.value = ''
  try {
    const { jobId } = await api<{ jobId: string }>(`/pages/${props.pageId}/unpublish`, { method: 'POST', body: {} })
    const job = await waitForJob(jobId, 60_000)
    if (job.state === 'failed') throw new ApiError(500, 'failed', job.lastError ?? 'The page could not be taken offline.')
    confirming.value = null
    emit('changed')
  } catch (err) {
    confirming.value = null
    error.value = err instanceof ApiError ? err.message : 'The page could not be taken offline.'
  } finally {
    busy.value = false
  }
}

async function deletePage() {
  busy.value = true
  error.value = ''
  try {
    await api(`/pages/${props.pageId}`, { method: 'DELETE' })
    confirming.value = null
    await navigateTo('/pages')
  } catch (err) {
    confirming.value = null
    error.value = err instanceof ApiError ? err.message : 'The page could not be deleted.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div v-if="actions.takeOffline || actions.delete || actions.deleteHint" class="inline-flex items-center gap-2">
    <FwbButton v-if="actions.takeOffline" size="sm" color="light" data-testid="page-take-offline" @click="confirming = 'offline'">Take offline</FwbButton>
    <FwbButton v-if="actions.delete || actions.deleteHint" size="sm" color="light" :disabled="!actions.delete" :title="actions.deleteHint ?? undefined" data-testid="page-delete" @click="confirming = 'delete'">Delete</FwbButton>
    <span v-if="error" class="max-w-xs text-sm text-red-700 dark:text-red-300" role="alert" data-testid="page-action-error">{{ error }}</span>

    <BuilderSimpleModal v-if="confirming === 'offline'" title="Take this page offline?" @close="confirming = null">
      <p class="m-0 text-sm text-gray-700 dark:text-gray-300">“{{ title }}” will stop being on the live site. Its draft stays, and you can publish it again later.</p>
      <template #footer>
        <div class="flex justify-end gap-2">
          <FwbButton color="light" @click="confirming = null">Cancel</FwbButton>
          <FwbButton :disabled="busy" @click="takeOffline">{{ busy ? 'Taking offline…' : 'Take offline' }}</FwbButton>
        </div>
      </template>
    </BuilderSimpleModal>

    <BuilderSimpleModal v-if="confirming === 'delete'" title="Delete this page?" @close="confirming = null">
      <p class="m-0 text-sm text-gray-700 dark:text-gray-300">“{{ title }}” moves to the bin. You can restore it from Pages, Bin.</p>
      <template #footer>
        <div class="flex justify-end gap-2">
          <FwbButton color="light" @click="confirming = null">Cancel</FwbButton>
          <FwbButton color="red" :disabled="busy" @click="deletePage">{{ busy ? 'Deleting…' : 'Delete' }}</FwbButton>
        </div>
      </template>
    </BuilderSimpleModal>
  </div>
</template>
