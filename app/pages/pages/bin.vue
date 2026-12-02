<script setup lang="ts">
// Deleted pages. Restoring one brings it back as a draft (never live), at its old address if that is free.
import { api, ApiError } from '../../utils/api'
import { timeAgo } from '../../utils/format'
import { can } from '#shared/roles'

definePageMeta({ layout: 'builder' })

interface BinItem {
  id: string
  title: string
  path: string | null
  deletedAt: string
}

const { user } = useSession()
const items = ref<BinItem[]>([])
const loading = ref(true)
const error = ref('')
const notice = ref('')
const restoring = ref<string | null>(null)
const allowed = computed(() => Boolean(user.value && can(user.value, 'page.restoreFromBin')))

async function load() {
  loading.value = true
  error.value = ''
  try {
    items.value = (await api<{ items: BinItem[] }>('/pages/bin')).items
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load the bin.'
  } finally {
    loading.value = false
  }
}

async function restore(item: BinItem) {
  restoring.value = item.id
  error.value = ''
  notice.value = ''
  try {
    const result = await api<{ page: { id: string; path: string }; moved: boolean }>(`/pages/${item.id}/restore`, { method: 'POST', body: {} })
    notice.value = result.moved
      ? `“${item.title}” is back as a draft at ${result.page.path}, because its old address or parent was taken.`
      : `“${item.title}” is back as a draft.`
    items.value = items.value.filter((i) => i.id !== item.id)
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not restore that page.'
  } finally {
    restoring.value = null
  }
}

onMounted(load)
</script>

<template>
  <div class="sb-page">
    <UiPageHeader title="Bin" description="Pages that were deleted. Restore one to bring it back as a draft." :back="{ to: '/pages', label: 'Pages' }" />
    <FwbAlert v-if="error" type="danger" class="mb-4">{{ error }}</FwbAlert>
    <FwbAlert v-if="notice" type="success" class="mb-4" data-testid="bin-notice">{{ notice }} <NuxtLink to="/pages">Back to pages</NuxtLink></FwbAlert>
    <p v-if="loading" class="text-gray-500 dark:text-gray-400">Loading the bin…</p>
    <UiEmptyState v-else-if="!items.length" icon="pages" title="The bin is empty" description="Deleted pages wait here until you restore them." />
    <ul v-else class="m-0 flex list-none flex-col gap-2 p-0">
      <li v-for="item in items" :key="item.id" data-testid="bin-row" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
        <div class="min-w-0">
          <p class="m-0 break-words text-base font-semibold text-gray-900 dark:text-white">{{ item.title }}</p>
          <p class="m-0 truncate font-mono text-xs text-gray-500 dark:text-gray-400">{{ item.path || 'No address' }} · deleted {{ timeAgo(item.deletedAt) }}</p>
        </div>
        <FwbButton v-if="allowed" size="sm" color="light" :disabled="restoring === item.id" @click="restore(item)">{{ restoring === item.id ? 'Restoring…' : 'Restore' }}</FwbButton>
      </li>
    </ul>
  </div>
</template>
