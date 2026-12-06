<script setup lang="ts">
import { api, ApiError } from '../../utils/api'
import { embedInputConfig, EMBED_INPUT_HINTS, EMBED_PROVIDER_LABELS, resolveEmbed, type EmbedProvider } from '#shared/embeds'
import { EMBED_PROVIDER_KEYS } from '#shared/settings'

definePageMeta({ layout: 'builder' })

interface EmbedItem {
  id: string
  provider: string
  name: string
  config: Record<string, string>
}

const items = ref<EmbedItem[]>([])
const allowedProviders = ref<string[]>([...EMBED_PROVIDER_KEYS])
const embedHosts = ref<string[]>([])
const embedAnyHost = ref(false)
const loading = ref(true)
const busy = ref(false)
const error = ref('')
const name = ref('')
const provider = ref<string>('vimeo')
const input = ref('')

const providers = computed(() => EMBED_PROVIDER_KEYS.filter((key) => allowedProviders.value.includes(key)))
const hint = computed(() => EMBED_INPUT_HINTS[provider.value as EmbedProvider] ?? '')
const resolved = computed(() => {
  const raw = input.value.trim()
  if (!raw) return null
  return resolveEmbed(provider.value, embedInputConfig(provider.value, input.value), { embedHosts: embedHosts.value, embedAnyHost: embedAnyHost.value })
})
const preview = computed(() => (resolved.value?.ok && resolved.value.view.src ? resolved.value.view : null))
const previewAttrs = computed(() => {
  if (!preview.value) return {}
  const attrs: Record<string, string> = {
    src: preview.value.src!,
    title: name.value.trim() || 'Embed preview',
    referrerpolicy: preview.value.referrerPolicy,
  }
  if (preview.value.sandbox) attrs.sandbox = preview.value.sandbox
  if (preview.value.allow) attrs.allow = preview.value.allow
  return attrs
})

function summary(item: EmbedItem): string {
  const config = item.config ?? {}
  if (typeof config.url === 'string') return config.url
  if (typeof config.videoId === 'string') return config.hash ? `${config.videoId} (${config.hash})` : config.videoId
  if (typeof config.eventId === 'string') return `${config.host ?? 'eventbrite'} ${config.eventId}`
  if (typeof config.formId === 'string') return config.formId
  return item.provider
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await api<{ items: EmbedItem[]; allowedProviders: string[]; embedHosts: string[]; embedAnyHost: boolean }>('/embeds')
    items.value = data.items
    allowedProviders.value = data.allowedProviders
    embedHosts.value = data.embedHosts
    embedAnyHost.value = data.embedAnyHost
    if (!allowedProviders.value.includes(provider.value) && allowedProviders.value[0]) provider.value = allowedProviders.value[0]
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load embeds.'
  } finally {
    loading.value = false
  }
}

async function add() {
  if (!resolved.value?.ok || !name.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    await api('/embeds', { method: 'POST', body: { provider: provider.value, name: name.value.trim(), config: embedInputConfig(provider.value, input.value) } })
    name.value = ''
    input.value = ''
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not add that embed.'
  } finally {
    busy.value = false
  }
}

async function remove(item: EmbedItem) {
  if (!confirm(`Delete ${item.name}? Pages keep it until they are published again.`)) return
  busy.value = true
  error.value = ''
  try {
    await api(`/embeds/${item.id}`, { method: 'DELETE' })
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not delete that embed.'
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="sb-page">
    <UiPageHeader title="Forms and embeds" description="Register a form or embed by name, then place it with the Embed or Donation form section." />
    <p class="mb-6 max-w-2xl text-sm text-gray-600 dark:text-gray-400">
      Which providers and hosts pages may use is set in <NuxtLink to="/settings/security" class="text-blue-700 underline dark:text-blue-400">Settings › Security</NuxtLink>.
    </p>
    <p v-if="loading" class="text-gray-500 dark:text-gray-400">Loading…</p>
    <template v-else>
      <FwbAlert v-if="error" type="danger" class="mb-4">{{ error }}</FwbAlert>
      <p v-if="!items.length" class="mb-6 text-sm text-gray-600 dark:text-gray-400">No embeds yet.</p>
      <ul v-else class="m-0 mb-8 grid max-w-3xl list-none gap-3 p-0" data-testid="embed-list">
        <li v-for="item in items" :key="item.id" data-testid="embed-row" class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700">
          <div class="min-w-0">
            <strong class="text-gray-900 dark:text-gray-100">{{ item.name }}</strong>
            <p class="m-0 text-sm text-gray-500 dark:text-gray-400">{{ EMBED_PROVIDER_LABELS[item.provider as EmbedProvider] ?? item.provider }}</p>
            <p class="m-0 break-all font-mono text-xs text-gray-600 dark:text-gray-300">{{ summary(item) }}</p>
          </div>
          <FwbButton size="xs" color="red" :disabled="busy" data-testid="embed-delete" @click="remove(item)">Delete</FwbButton>
        </li>
      </ul>
      <p class="mb-4 max-w-2xl text-xs text-gray-500 dark:text-gray-400">Deleting an embed takes it off the list. A page that already uses it keeps it until that page is published again.</p>

      <form class="max-w-xl" data-testid="embed-form" @submit.prevent="add">
        <h2 class="mb-3 text-lg font-semibold text-gray-900 dark:text-gray-100">Add an embed</h2>
        <label class="mb-3 grid gap-1 text-sm font-medium text-gray-900 dark:text-gray-100">Name
          <input v-model="name" required maxlength="100" data-testid="embed-name" class="rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal dark:border-gray-600 dark:bg-gray-800" />
        </label>
        <label class="mb-3 grid gap-1 text-sm font-medium text-gray-900 dark:text-gray-100">Provider
          <select v-model="provider" data-testid="embed-provider" class="rounded-lg border border-gray-300 bg-white p-2 font-normal dark:border-gray-600 dark:bg-gray-800 dark:text-white">
            <option v-for="key in providers" :key="key" :value="key">{{ EMBED_PROVIDER_LABELS[key] }}</option>
          </select>
        </label>
        <label class="mb-1 grid gap-1 text-sm font-medium text-gray-900 dark:text-gray-100">URL or id
          <input v-model="input" required data-testid="embed-input" class="rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal dark:border-gray-600 dark:bg-gray-800" />
        </label>
        <p class="mb-3 text-sm text-gray-500 dark:text-gray-400">{{ hint }}</p>
        <p v-if="resolved && !resolved.ok" class="mb-3 text-sm text-red-700 dark:text-red-400">{{ resolved.error }}</p>
        <p v-else-if="resolved?.ok && !resolved.view.src" class="mb-3 text-sm text-gray-500 dark:text-gray-400">This form loads on the published page, not in this preview.</p>
        <iframe v-if="preview" data-testid="embed-preview" class="mb-4 w-full rounded-lg border border-gray-200 dark:border-gray-700" style="min-height: 20rem" v-bind="previewAttrs" />
        <FwbButton type="submit" :disabled="busy || !name.trim() || !resolved?.ok" data-testid="embed-add">{{ busy ? 'Adding…' : 'Add' }}</FwbButton>
      </form>
    </template>
  </div>
</template>
