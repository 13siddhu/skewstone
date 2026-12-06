<script setup lang="ts">
// Section types (Spencer, 3 Dec 2026 16:29): types on the left, live preview in the middle, CSS and defaults on the
// right. CSS goes live for every section of the type on save; defaults only fill sections added later.
import { api, ApiError } from '../../utils/api'
import { parseDefaults, type SectionTypeItem } from '../../utils/section-types'
import TypeList from '../../components/sections/TypeList.vue'
import PreviewPane from '../../components/sections/PreviewPane.vue'
import StyleForm from '../../components/sections/StyleForm.vue'
import { can } from '#shared/roles'

definePageMeta({ layout: 'builder' })

const items = ref<SectionTypeItem[]>([])
const loading = ref(true)
const loadError = ref('')
const notice = ref('')
const errors = ref<string[]>([])
const busy = ref(false)
const selected = ref<string | null>(null)
const css = ref('')
const defaultsText = ref('{}')
const payload = ref<Record<string, unknown> | null>(null)
const expanded = ref(false)
// Liquid Glass per type (ADR 0027): on/off and a tint. Only admins may change it.
const glassOn = ref(true)
const glassTint = ref('')
const { user } = useSession()
const canGlass = computed(() => !!user.value && can(user.value, 'glass.manage'))
const glassOf = () => (glassOn.value ? (glassTint.value ? { tint: glassTint.value } : null) : { off: true, ...(glassTint.value ? { tint: glassTint.value } : {}) })
let timer: ReturnType<typeof setTimeout> | null = null
const current = computed(() => items.value.find((item) => item.type === selected.value) ?? null)

function messages(err: unknown): string[] {
  if (!(err instanceof ApiError)) return ['Something went wrong.']
  const fields = Array.isArray(err.details.fields) ? (err.details.fields as { path?: string; message?: string }[]) : []
  return fields.length ? fields.map((f) => `${f.path}: ${f.message}`) : [err.message]
}

/** Redraw the preview a moment after typing stops. Bad defaults JSON keeps the last good preview. */
function refreshPreview(wait = 400) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    const defaults = parsedOrNull()
    if (selected.value && defaults) payload.value = { type: selected.value, css: css.value, defaults }
  }, wait)
}
const parsedOrNull = () => parseDefaults(defaultsText.value)

function select(type: string) {
  const item = items.value.find((row) => row.type === type)
  if (!item) return
  selected.value = type
  css.value = item.css
  defaultsText.value = JSON.stringify(item.defaults, null, 2)
  glassOn.value = !item.glass?.off
  glassTint.value = item.glass?.tint ?? ''
  errors.value = []
  notice.value = ''
  refreshPreview(0)
}

async function load() {
  try {
    items.value = (await api<{ components: SectionTypeItem[] }>('/components')).components
    if (items.value[0]) select(items.value[0].type)
  } catch (err) {
    loadError.value = err instanceof ApiError ? err.message : 'Section types could not be loaded.'
  } finally {
    loading.value = false
  }
}

async function save() {
  const defaults = parsedOrNull()
  if (!current.value) return
  if (!defaults) return void (errors.value = ['Defaults must be a JSON object, for example {"text": "..."}.'])
  busy.value = true
  errors.value = []
  try {
    const glass = current.value.glassKind && canGlass.value ? { glass: glassOf() } : {}
    const saved = await api<{ css: string; defaults: Record<string, unknown>; rebuilding: boolean; glass?: SectionTypeItem['glass'] }>('/components', { method: 'PUT', body: { type: current.value.type, css: css.value, defaults, ...glass } })
    Object.assign(current.value, { css: saved.css, defaults: saved.defaults, ...(saved.glass !== undefined ? { glass: saved.glass } : {}) })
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
  <div class="sb-full flex min-h-0 flex-col">
    <header v-if="!expanded" class="border-b border-gray-200 bg-white px-4 py-2 dark:border-gray-800 dark:bg-gray-900">
      <h1 class="m-0 text-lg font-semibold text-gray-900 dark:text-gray-100">Sections</h1>
      <p class="m-0 text-sm text-gray-600 dark:text-gray-400">Style every section of a type at once, and choose what new sections of that type start with.</p>
    </header>
    <FwbAlert v-if="loadError" type="danger" class="m-4">{{ loadError }}</FwbAlert>
    <p v-else-if="loading" class="m-4 text-gray-500 dark:text-gray-400">Loading section types...</p>
    <div v-else class="flex min-h-0 flex-1 flex-col lg:flex-row" data-testid="sections-panes">
      <aside v-if="!expanded" class="max-h-64 shrink-0 overflow-y-auto border-gray-200 bg-white lg:max-h-none lg:w-56 lg:border-r dark:border-gray-800 dark:bg-gray-900">
        <TypeList :items="items" :selected="selected" @select="select" />
      </aside>
      <PreviewPane v-model:expanded="expanded" :payload="payload" />
      <aside v-if="current && !expanded" class="shrink-0 overflow-y-auto border-gray-200 bg-white lg:w-96 lg:border-l dark:border-gray-800 dark:bg-gray-900">
        <StyleForm v-model:css="css" v-model:defaults="defaultsText" v-model:glass-on="glassOn" v-model:glass-tint="glassTint" :can-glass="canGlass" :item="current" :busy="busy" :notice="notice" :errors="errors" @save="save" @edit="refreshPreview()" />
      </aside>
    </div>
  </div>
</template>
