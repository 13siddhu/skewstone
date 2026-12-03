<script setup lang="ts">
// "Share preview" (G12): make a read-only link to a draft for someone with no sign-in, see the links already made, and
// end them. The link itself is shown once, right after it is made. The API checks every right; this only mirrors it.
import { api, ApiError } from '../../utils/api'

type State = 'active' | 'expired' | 'revoked' | 'ended' | 'live'
interface LinkView {
  id: string
  prefix: string
  label: string | null
  createdBy: { id: string; name: string }
  createdAt: string
  expiresAt: string
  lastViewedAt: string | null
  viewCount: number
  state: State
  newerDraft: boolean
}
interface ListPayload {
  enabled: boolean
  serverOff: boolean
  configured: boolean
  links: LinkView[]
}

const props = defineProps<{ subjectType: 'page' | 'change'; subjectId: string; title: string }>()

const STATE_LABELS: Record<State, string> = { active: 'Working', expired: 'Expired', revoked: 'Ended by hand', ended: 'Ended', live: 'Now live' }
const DAYS = [
  { value: 1, label: '1 day' },
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
]

const open = ref(false)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const data = ref<ListPayload | null>(null)
const days = ref(7)
const label = ref('')
const made = ref<string | null>(null)
const copied = ref(false)

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const query = computed(() => `/preview-links?subjectType=${props.subjectType}&subjectId=${encodeURIComponent(props.subjectId)}`)

async function load() {
  loading.value = true
  error.value = ''
  try {
    data.value = await api<ListPayload>(query.value)
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load the preview links.'
  } finally {
    loading.value = false
  }
}

function show() {
  open.value = true
  made.value = null
  copied.value = false
  void load()
}

async function make() {
  busy.value = true
  error.value = ''
  try {
    const r = await api<{ url: string }>('/preview-links', { method: 'POST', body: { subjectType: props.subjectType, subjectId: props.subjectId, days: days.value, label: label.value.trim() || null } })
    made.value = r.url
    copied.value = false
    label.value = ''
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not make the link.'
  } finally {
    busy.value = false
  }
}

async function copy() {
  if (!made.value) return
  try {
    await navigator.clipboard.writeText(made.value)
    copied.value = true
  } catch {
    copied.value = false
  }
}

async function revoke(id: string) {
  busy.value = true
  error.value = ''
  try {
    await api(`/preview-links/${id}`, { method: 'DELETE' })
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not end the link.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <span class="inline-flex">
    <FwbButton size="sm" color="light" data-testid="share-preview" @click="show">Share preview</FwbButton>
    <BuilderSimpleModal v-if="open" :title="`Share a preview of “${title}”`" @close="open = false">
      <p class="mt-0 text-sm text-gray-700 dark:text-gray-300">
        A preview link shows this draft, read only, to someone without a sign-in. It shows the draft as it is now: later edits need a new link. It stops working when it expires, when you end it, or when the draft goes live.
      </p>
      <FwbAlert v-if="error" type="danger" class="mb-3">{{ error }}</FwbAlert>
      <p v-if="loading && !data" class="text-sm text-gray-500 dark:text-gray-400">Loading…</p>
      <template v-else-if="data">
        <FwbAlert v-if="data.serverOff" type="warning" class="mb-3">Preview links are switched off on the server.</FwbAlert>
        <FwbAlert v-else-if="!data.enabled" type="warning" class="mb-3">Preview links are off. An admin can turn them on in Settings, Security.</FwbAlert>
        <FwbAlert v-else-if="!data.configured" type="warning" class="mb-3">The server has no preview address set (SITEBUILDER_PREVIEW_ORIGIN), so links can't be made yet.</FwbAlert>
        <form v-else class="mb-4 flex flex-wrap items-end gap-3" @submit.prevent="make">
          <label class="text-sm text-gray-800 dark:text-gray-200">
            <span class="mb-1 block">Works for</span>
            <select v-model.number="days" class="rounded-lg border border-gray-300 bg-gray-50 p-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white" data-testid="share-days">
              <option v-for="d in DAYS" :key="d.value" :value="d.value">{{ d.label }}</option>
            </select>
          </label>
          <label class="min-w-[12rem] flex-1 text-sm text-gray-800 dark:text-gray-200">
            <span class="mb-1 block">Who it's for (optional)</span>
            <input v-model="label" maxlength="80" placeholder="For example: trustees" class="w-full rounded-lg border border-gray-300 bg-gray-50 p-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white" data-testid="share-label" />
          </label>
          <FwbButton type="submit" :disabled="busy" data-testid="share-make">{{ busy ? 'Making…' : 'Make link' }}</FwbButton>
        </form>

        <div v-if="made" class="mb-4 rounded-lg border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-700 dark:bg-emerald-950" data-testid="share-made">
          <p class="m-0 mb-2 text-sm font-medium text-emerald-900 dark:text-emerald-100">Copy the link now. It won't be shown again. Anyone who has it can see this draft until it ends.</p>
          <div class="flex flex-wrap items-center gap-2">
            <input :value="made" readonly class="min-w-0 flex-1 rounded border border-gray-300 bg-white p-2 font-mono text-xs dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" @focus="($event.target as HTMLInputElement).select()" />
            <FwbButton size="sm" @click="copy">{{ copied ? 'Copied' : 'Copy' }}</FwbButton>
          </div>
        </div>

        <h3 class="mb-2 mt-0 text-sm font-semibold text-gray-900 dark:text-gray-100">Links made for this {{ subjectType === 'change' ? 'change' : 'page' }}</h3>
        <p v-if="!data.links.length" class="m-0 text-sm text-gray-500 dark:text-gray-400">None yet.</p>
        <ul v-else class="m-0 list-none space-y-2 p-0" data-testid="share-list">
          <li v-for="l in data.links" :key="l.id" class="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 p-2 text-sm dark:border-gray-700">
            <span class="min-w-0 text-gray-800 dark:text-gray-200">
              <strong>{{ l.label || 'Preview link' }}</strong>
              <code class="ml-1 text-xs text-gray-500">{{ l.prefix }}…</code>
              <span class="block text-xs text-gray-500 dark:text-gray-400">
                By {{ l.createdBy.name }}, {{ day(l.createdAt) }}. {{ l.state === 'active' ? `Ends ${day(l.expiresAt)}.` : STATE_LABELS[l.state] + '.' }}
                Opened {{ l.viewCount }} {{ l.viewCount === 1 ? 'time' : 'times' }}{{ l.lastViewedAt ? `, last ${day(l.lastViewedAt)}` : '' }}.
                <template v-if="l.state === 'active' && l.newerDraft"> There is a newer draft than this link shows.</template>
              </span>
            </span>
            <FwbButton v-if="l.state === 'active'" size="xs" color="light" :disabled="busy" @click="revoke(l.id)">End link</FwbButton>
          </li>
        </ul>
      </template>
      <template #footer>
        <div class="flex justify-end"><FwbButton color="light" @click="open = false">Close</FwbButton></div>
      </template>
    </BuilderSimpleModal>
  </span>
</template>
