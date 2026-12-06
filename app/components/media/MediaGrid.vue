<script setup lang="ts">
import { api, apiUpload, ApiError, waitForJob } from '../../utils/api'
import type { MediaItem } from '../../utils/media'
import { mediaFileUrl } from '../../utils/media'

const props = defineProps<{
  kind?: 'image' | 'video' | 'document' | 'font'
  selectedId?: string | null
}>()

const FILE_EXT = new Set(['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'csv', 'txt', 'woff2'])

const accept = computed(() => {
  if (props.kind === 'image' || props.kind === 'video') return 'image/jpeg,image/png,image/webp,image/avif,video/mp4,video/webm'
  if (props.kind === 'document' || props.kind === 'font') return '.pdf,.docx,.xlsx,.pptx,.odt,.csv,.txt,.woff2'
  return 'image/jpeg,image/png,image/webp,image/avif,image/svg+xml,video/mp4,video/webm,.pdf,.docx,.xlsx,.pptx,.odt,.csv,.txt,.woff2'
})

function takeFile(file: File): boolean {
  const photoOrVideo = file.type.startsWith('image/') || file.type.startsWith('video/')
  if (props.kind === 'image' || props.kind === 'video') return photoOrVideo
  if (photoOrVideo) return true
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  return FILE_EXT.has(ext)
}
const emit = defineEmits<{ choose: [item: MediaItem]; uploaded: [item: MediaItem] }>()

const items = ref<MediaItem[]>([])
const total = ref(0)
const search = ref('')
const loading = ref(true)
const error = ref('')
const uploading = ref(false)
const dragOver = ref(false)
const input = ref<HTMLInputElement | null>(null)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const q = new URLSearchParams()
    if (search.value) q.set('search', search.value)
    if (props.kind) q.set('kind', props.kind)
    q.set('pageSize', '50')
    const data = await api<{ items: MediaItem[]; total: number }>(`/media?${q.toString()}`)
    items.value = data.items
    total.value = data.total
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load the media library.'
  } finally {
    loading.value = false
  }
}

onMounted(load)
watch(() => props.kind, load)

async function uploadFiles(files: FileList | File[]) {
  const list = [...files].filter((f) => takeFile(f))
  if (!list.length) {
    error.value = props.kind === 'image' || props.kind === 'video' ? 'Use a JPEG, PNG, WebP, AVIF or a prepared video.' : 'Use a photo, a prepared video, a document (PDF, Word, Excel, PowerPoint, OpenDocument, csv or txt) or a WOFF2 font.'
    return
  }
  uploading.value = true
  error.value = ''
  try {
    let last: MediaItem | null = null
    for (const file of list) {
      const result = await apiUpload<{ media: MediaItem; jobId: string | null; duplicate?: boolean }>('/media', file)
      last = result.media
      if (result.jobId) {
        const job = await waitForJob(result.jobId)
        if (job.state === 'failed') throw new ApiError(500, 'job_failed', job.lastError || 'Making web-friendly sizes failed.')
      }
    }
    await load()
    if (last) {
      const fresh = items.value.find((i) => i.id === last!.id) ?? last
      emit('uploaded', fresh)
      emit('choose', fresh)
    }
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not upload that file.'
  } finally {
    uploading.value = false
  }
}

function onDrop(event: DragEvent) {
  dragOver.value = false
  const files = event.dataTransfer?.files
  if (files?.length) void uploadFiles(files)
}

defineExpose({ load, items: () => items.value })
</script>

<template>
  <div>
    <div class="mb-4 flex flex-wrap items-center gap-3">
      <div class="w-64 max-w-full">
        <FwbInput v-model="search" :placeholder="kind === 'document' || kind === 'font' ? 'Search files' : kind ? 'Search photos' : 'Search the library'" @keyup.enter="load" />
      </div>
      <FwbButton color="light" size="sm" @click="load">Search</FwbButton>
      <input ref="input" type="file" :accept="accept" multiple class="hidden" @change="input?.files && uploadFiles(input.files); if (input) input.value = ''" />
      <FwbButton size="sm" @click="input?.click()">Upload</FwbButton>
    </div>
    <FwbAlert v-if="error" type="danger" class="mb-4">{{ error }}</FwbAlert>
    <p v-if="uploading" class="mb-3 text-sm text-gray-600 dark:text-gray-400">Making web-friendly sizes…</p>

    <div
      class="rounded-lg border border-dashed p-3"
      :class="dragOver ? 'border-blue-400 bg-blue-50 dark:bg-blue-950' : 'border-gray-200 dark:border-gray-700'"
      @dragover.prevent="dragOver = true"
      @dragleave="dragOver = false"
      @drop.prevent="onDrop"
    >
      <p v-if="loading" class="p-6 text-gray-500 dark:text-gray-400">Loading photos…</p>
      <p v-else-if="!items.length" class="p-6 text-center text-gray-500 dark:text-gray-400">{{ kind === 'document' || kind === 'font' ? 'No files yet.' : kind ? 'No photos yet. Drag some here.' : 'No files yet. Drag a photo, video or document here.' }}</p>
      <ul v-else class="m-0 grid list-none grid-cols-2 gap-3 p-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        <li v-for="item in items" :key="item.id">
          <button
            type="button"
            class="block w-full overflow-hidden rounded-md border bg-gray-100 dark:bg-gray-800 text-left"
            :class="selectedId === item.id ? 'border-blue-600 ring-2 ring-blue-200' : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-500'"
            @click.stop="emit('choose', item)"
          >
            <img
              v-if="item.kind !== 'document' && item.kind !== 'font' && (item.preview || item.placeholder)"
              :src="item.preview ? mediaFileUrl(item.id, item.preview) : item.placeholder!"
              :alt="item.alt || item.filename"
              class="aspect-square h-auto w-full object-cover"
            />
            <div v-else-if="item.kind === 'document' || item.kind === 'font'" class="flex aspect-square flex-col items-center justify-center gap-1 text-gray-500 dark:text-gray-400">
              <svg viewBox="0 0 24 24" class="h-8 w-8" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5">
                <path d="M7 3.5h7l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-10.5A1.5 1.5 0 0 1 5.5 20V5A1.5 1.5 0 0 1 7 3.5z" />
                <path d="M14 3.5V9h5.5" />
                <path d="M8 13h8M8 16.5h8" />
              </svg>
              <span class="text-xs">{{ item.kind === 'font' ? 'Font' : 'Document' }}</span>
            </div>
            <div v-else class="flex aspect-square items-center justify-center text-xs text-gray-500 dark:text-gray-400">
              {{ item.status === 'processing' ? 'Processing…' : item.filename }}
            </div>
            <span class="block truncate px-2 py-1 text-xs text-gray-600 dark:text-gray-400">{{ item.filename }}</span>
          </button>
        </li>
      </ul>
      <p v-if="total" class="mt-3 px-1 text-sm text-gray-500 dark:text-gray-400">{{ total }} {{ total === 1 ? 'item' : 'items' }}</p>
    </div>
  </div>
</template>
