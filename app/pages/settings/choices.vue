<script setup lang="ts">
import { DEFAULT_CHECK_LEVELS, type CheckLevel, type CheckLevels } from '#shared/choices'
import { api, ApiError } from '../../utils/api'
import { emptyToNull, type SettingsPayload } from '../../utils/settings'
import SettingsNav from '../../components/settings/SettingsNav.vue'

definePageMeta({ layout: 'builder' })

const loading = ref(true)
const saving = ref(false)
const error = ref('')
const saved = ref('')
const levels = ref<CheckLevels>({ ...DEFAULT_CHECK_LEVELS })
const customCode = ref(false)
const headHtml = ref('')

const CHECKS: { key: Exclude<keyof CheckLevels, 'pageTypeRules'>; label: string; note: string }[] = [
  { key: 'altText', label: 'Photo descriptions (alt text)', note: 'Screen readers need these. Mark a photo decorative to skip it.' },
  { key: 'emptyHeadings', label: 'Empty headings', note: 'A heading with no text.' },
  { key: 'headingOrder', label: 'Heading order', note: 'For example a level 4 heading straight after a level 2.' },
  { key: 'placeholders', label: 'Placeholder text', note: 'Lorem ipsum, TODO, [heading] and similar.' },
]
const LEVELS: { value: CheckLevel; label: string }[] = [
  { value: 'block', label: 'Stop the publish' },
  { value: 'warn', label: 'Warn only' },
  { value: 'off', label: 'Off' },
]

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await api<SettingsPayload>('/settings')
    const c = data.settings.choices ?? {}
    levels.value = { ...DEFAULT_CHECK_LEVELS, ...(c.checks ?? {}) }
    customCode.value = c.customCode ?? false
    headHtml.value = c.headHtml ?? ''
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load settings.'
  } finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  error.value = ''
  saved.value = ''
  try {
    const data = await api<SettingsPayload>('/settings', {
      method: 'PATCH',
      body: { choices: { checks: { ...levels.value }, customCode: customCode.value, headHtml: emptyToNull(headHtml.value) } },
    })
    saved.value = data.rebuilding ? 'Saved. Updating the live site now.' : 'Saved.'
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not save settings.'
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="sb-page">
    <SettingsNav>
      <template #title>
        <h1 class="m-0 text-2xl font-semibold text-gray-900 dark:text-gray-100">Checks and code</h1>
      </template>
    </SettingsNav>
    <p class="mb-6 max-w-2xl text-gray-600 dark:text-gray-400">Your site, your call. These start with sensible defaults. A check set to stop the publish can still be published anyway with a short reason, which goes in the audit log.</p>
    <p v-if="loading" class="text-gray-500 dark:text-gray-400">Loading settings…</p>
    <form v-else class="max-w-2xl" data-testid="choices-form" @submit.prevent="save">
      <FwbAlert v-if="error" type="danger" class="mb-4">{{ error }}</FwbAlert>
      <FwbAlert v-else-if="saved" type="success" class="mb-4">{{ saved }}</FwbAlert>
      <h2 class="mb-3 text-lg font-semibold text-gray-900 dark:text-gray-100">Publish checks</h2>
      <div v-for="check in CHECKS" :key="check.key" class="mb-4">
        <label :for="`check-${check.key}`" class="block text-sm font-medium text-gray-900 dark:text-gray-100">{{ check.label }}</label>
        <p class="m-0 mb-1 text-sm text-gray-500 dark:text-gray-400">{{ check.note }}</p>
        <select :id="`check-${check.key}`" v-model="levels[check.key]" class="rounded-lg border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-white">
          <option v-for="level in LEVELS" :key="level.value" :value="level.value">{{ level.label }}</option>
        </select>
      </div>
      <div class="mb-8">
        <label for="check-pageTypeRules" class="block text-sm font-medium text-gray-900 dark:text-gray-100">Page-type rules</label>
        <p class="m-0 mb-1 text-sm text-gray-500 dark:text-gray-400">Which sections a page type allows or needs. "Warn only" lets any section go on any page.</p>
        <select id="check-pageTypeRules" v-model="levels.pageTypeRules" class="rounded-lg border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-white">
          <option value="block">Enforce</option>
          <option value="warn">Warn only</option>
        </select>
      </div>
      <h2 class="mb-3 text-lg font-semibold text-gray-900 dark:text-gray-100">Custom HTML</h2>
      <label class="mb-2 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"><input v-model="customCode" type="checkbox" data-testid="custom-code" /> Allow custom HTML and scripts</label>
      <p class="mb-4 text-sm text-gray-500 dark:text-gray-400">Adds a Custom HTML section and a head snippet. Anyone who can edit pages can then add code that runs on your public site, so only turn it on if you trust your editors and agents. Scripts and frames from the addresses it names are allowed automatically.</p>
      <div v-if="customCode" class="mb-6">
        <label for="head-html" class="mb-1 block text-sm font-medium text-gray-900 dark:text-gray-100">Head snippet (every page)</label>
        <textarea id="head-html" v-model="headHtml" rows="6" class="w-full rounded-lg border border-gray-300 bg-white p-2 font-mono text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-white" placeholder="&lt;script src=&quot;https://example.com/widget.js&quot; defer&gt;&lt;/script&gt;" />
      </div>
      <FwbButton type="submit" :disabled="saving">{{ saving ? 'Saving…' : 'Save' }}</FwbButton>
    </form>
  </div>
</template>
