<script setup lang="ts">
// Section types (Spencer, 3 Dec 2026): the site's CSS for every section of a type, with a live preview, and default
// props for sections added from now on. Core and plugin types alike. Editors and up; agents use set_component_style.
import { api, ApiError } from '../../utils/api'
import SettingsNav from '../../components/settings/SettingsNav.vue'
import RenderedPage from '../../components/preview/RenderedPage.vue'

definePageMeta({ layout: 'builder' })

interface ComponentItem {
  type: string
  label: string
  category: string
  plugin?: string
  css: string
  defaults: Record<string, unknown>
  sample: Record<string, unknown>
}

const items = ref<ComponentItem[]>([])
const loading = ref(true)
const loadError = ref('')
const notice = ref('')
const errors = ref<string[]>([])
const busy = ref(false)
const selected = ref<string | null>(null)
const css = ref('')
const defaultsText = ref('{}')
const payload = ref<Record<string, unknown> | null>(null)
let timer: ReturnType<typeof setTimeout> | null = null

const current = computed(() => items.value.find((item) => item.type === selected.value) ?? null)
const groups = computed(() => {
  const out = new Map<string, ComponentItem[]>()
  for (const item of items.value) {
    const key = item.plugin ? `Plugin: ${item.plugin}` : item.category
    out.set(key, [...(out.get(key) ?? []), item])
  }
  return [...out.entries()]
})

function parsedDefaults(): Record<string, unknown> | null {
  try {
    const value = JSON.parse(defaultsText.value || '{}') as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function messages(err: unknown): string[] {
  if (!(err instanceof ApiError)) return ['Something went wrong.']
  const fields = Array.isArray(err.details.fields) ? (err.details.fields as { path?: string; message?: string }[]) : []
  return fields.length ? fields.map((f) => `${f.path}: ${f.message}`) : [err.message]
}

function select(type: string) {
  const item = items.value.find((row) => row.type === type)
  if (!item) return
  selected.value = type
  css.value = item.css
  defaultsText.value = JSON.stringify(item.defaults, null, 2)
  errors.value = []
  notice.value = ''
  refreshPreview(0)
}

/** Redraw the preview a moment after typing stops. Bad defaults JSON keeps the last good preview. */
function refreshPreview(wait = 400) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    const defaults = parsedDefaults()
    if (!selected.value || !defaults) return
    payload.value = { type: selected.value, css: css.value, defaults }
  }, wait)
}

async function load() {
  loading.value = true
  try {
    items.value = (await api<{ components: ComponentItem[] }>('/components')).components
    if (!selected.value && items.value[0]) select(items.value[0].type)
  } catch (err) {
    loadError.value = err instanceof ApiError ? err.message : 'Section types could not be loaded.'
  } finally {
    loading.value = false
  }
}

async function save() {
  const defaults = parsedDefaults()
  if (!current.value) return
  if (!defaults) {
    errors.value = ['Defaults must be a JSON object, for example {"text": "..."}.']
    return
  }
  busy.value = true
  errors.value = []
  try {
    const saved = await api<{ css: string; defaults: Record<string, unknown>; rebuilding: boolean }>('/components', { method: 'PUT', body: { type: current.value.type, css: css.value, defaults } })
    Object.assign(current.value, { css: saved.css, defaults: saved.defaults })
    defaultsText.value = JSON.stringify(saved.defaults, null, 2)
    notice.value = saved.rebuilding ? 'Saved. The live site is being rebuilt with the new CSS.' : 'Saved.'
  } catch (err) {
    errors.value = messages(err)
  } finally {
    busy.value = false
  }
}

onMounted(load)
onBeforeUnmount(() => timer && clearTimeout(timer))
</script>

<template>
  <div class="sb-page">
    <SettingsNav>
      <template #title>
        <h1 class="m-0 text-2xl font-semibold text-gray-900 dark:text-gray-100">Section types</h1>
      </template>
    </SettingsNav>
    <p class="mb-6 max-w-2xl text-gray-600 dark:text-gray-400">Style every section of a type at once, and choose what a new section of that type starts with. CSS goes live on every page when you save. Defaults only fill sections added from now on; existing sections keep what they have.</p>
    <FwbAlert v-if="loadError" type="danger" class="mb-4">{{ loadError }}</FwbAlert>
    <p v-if="loading" class="text-gray-500 dark:text-gray-400">Loading section types...</p>
    <div v-else class="flex flex-col gap-6 lg:flex-row">
      <nav class="w-full shrink-0 space-y-4 lg:w-56" aria-label="Section types">
        <div v-for="[group, rows] in groups" :key="group">
          <h2 class="m-0 mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{{ group }}</h2>
          <ul class="m-0 list-none space-y-0.5 p-0">
            <li v-for="row in rows" :key="row.type">
              <button
                type="button"
                data-testid="component-type"
                class="w-full rounded px-2 py-1 text-left text-sm"
                :class="row.type === selected ? 'bg-blue-100 font-semibold text-blue-900 dark:bg-blue-900/40 dark:text-blue-100' : 'text-gray-800 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800'"
                @click="select(row.type)"
              >
                {{ row.label }}<span v-if="row.css || Object.keys(row.defaults).length" class="ml-1 text-xs text-gray-500" title="Has site settings">•</span>
              </button>
            </li>
          </ul>
        </div>
      </nav>
      <form v-if="current" class="min-w-0 flex-1 space-y-4" @submit.prevent="save">
        <h2 class="m-0 text-lg font-semibold text-gray-900 dark:text-gray-100">{{ current.label }} <code class="text-sm font-normal text-gray-500">{{ current.type }}</code></h2>
        <FwbAlert v-if="notice" type="success">{{ notice }}</FwbAlert>
        <ul v-if="errors.length" class="m-0 list-none space-y-1 p-0" data-testid="component-errors">
          <li v-for="message in errors" :key="message" class="text-sm text-red-700 dark:text-red-400">{{ message }}</li>
        </ul>
        <label class="block text-sm text-gray-800 dark:text-gray-200">
          CSS for every {{ current.label }} section
          <textarea v-model="css" data-testid="component-css" rows="8" spellcheck="false" class="mt-1 block w-full rounded-lg border border-gray-300 p-2 font-mono text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" @input="refreshPreview()" />
        </label>
        <label class="block text-sm text-gray-800 dark:text-gray-200">
          Defaults for new sections (JSON, checked against the section's fields)
          <textarea v-model="defaultsText" data-testid="component-defaults" rows="5" spellcheck="false" class="mt-1 block w-full rounded-lg border border-gray-300 p-2 font-mono text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" @input="refreshPreview()" />
        </label>
        <p class="m-0 text-xs text-gray-500 dark:text-gray-400">Fields: {{ Object.keys(current.sample).join(', ') || 'none' }}</p>
        <FwbButton type="submit" data-testid="component-save" :disabled="busy">Save</FwbButton>
        <div class="h-[28rem] overflow-hidden rounded-lg border border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-950" aria-label="Preview">
          <RenderedPage v-if="payload" endpoint="/preview/component" :payload="payload" device="desktop" :selectable="false" :gutter="24" />
        </div>
      </form>
    </div>
  </div>
</template>
