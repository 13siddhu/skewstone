<script setup lang="ts">
// Liquid Glass on the published site (ADR 0027): one switch per site, off by default, admins only.
import { api, ApiError } from '../../utils/api'
import type { SettingsPayload } from '../../utils/settings'

const enabled = ref(false)
const loaded = ref(false)
const saving = ref(false)
const message = ref('')
const error = ref('')

onMounted(async () => {
  try {
    const data = await api<SettingsPayload>('/settings')
    enabled.value = (data.settings as { glass?: { enabled?: boolean } }).glass?.enabled ?? false
    loaded.value = true
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not load the glass setting.'
  }
})

async function save() {
  saving.value = true
  error.value = ''
  message.value = ''
  try {
    const r = await api<{ rebuilding?: boolean }>('/settings', { method: 'PATCH', body: { glass: { enabled: enabled.value } } })
    message.value = (enabled.value ? 'Liquid Glass is on.' : 'Liquid Glass is off.') + (r.rebuilding ? ' The public site is being rebuilt.' : '')
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not save.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="max-w-2xl" data-testid="glass-settings">
    <h2 class="mb-2 text-lg font-semibold text-gray-900 dark:text-gray-100">Liquid Glass</h2>
    <p class="mb-4 text-sm text-gray-600 dark:text-gray-400">
      Draw buttons and cards on the public site as liquid glass. The theme's look stays underneath: visitors with reduced motion, no WebGL or a low-end phone see it unchanged.
      Turn glass off or tint it for each section type in Sections. A section's own CSS can switch it off with <code>--sk-glass: off</code>.
    </p>
    <FwbAlert v-if="error" type="danger" class="mb-3">{{ error }}</FwbAlert>
    <FwbAlert v-else-if="message" type="success" class="mb-3">{{ message }}</FwbAlert>
    <form v-if="loaded" class="flex items-center gap-4" @submit.prevent="save">
      <label class="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
        <input v-model="enabled" type="checkbox" data-testid="glass-enabled" class="rounded border-gray-300 dark:border-gray-600" />
        Use Liquid Glass on this site
      </label>
      <FwbButton type="submit" size="sm" :disabled="saving" data-testid="glass-save">{{ saving ? 'Saving…' : 'Save' }}</FwbButton>
    </form>
  </section>
</template>
