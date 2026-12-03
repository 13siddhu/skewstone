<script setup lang="ts">
// Create a site (multisite, platform operators only). The API is POST /api/v1/sites; the creator becomes its first admin.
import { api, ApiError } from '../../utils/api'
import { suggestSlug } from '../../utils/site-slug'
import SettingsNav from '../../components/settings/SettingsNav.vue'

definePageMeta({ layout: 'builder' })
const { user, sites, load } = useSession()
const name = ref('')
const slug = ref('')
const slugTouched = ref(false)
const busy = ref(false)
const error = ref('')
const created = ref<{ siteId: string; slug: string } | null>(null)
watch(name, (n) => { if (!slugTouched.value) slug.value = suggestSlug(n) })

async function create() {
  busy.value = true
  error.value = ''
  try {
    created.value = await api<{ siteId: string; slug: string }>('/sites', { method: 'POST', body: { name: name.value, slug: slug.value || undefined } })
    name.value = ''
    slug.value = ''
    slugTouched.value = false
    await load()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not create the site.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="sb-page">
    <SettingsNav>
      <template #title>
        <h1 class="m-0 text-2xl font-semibold text-gray-900 dark:text-gray-100">Sites</h1>
      </template>
    </SettingsNav>
    <p v-if="!user?.isOperator" class="text-gray-600 dark:text-gray-400">Only a platform operator can create sites.</p>
    <template v-else>
      <p class="mb-4 max-w-2xl text-gray-600 dark:text-gray-400">A new site gets its own pages, media, people and address. You become its first admin and can invite others from its Users screen.</p>
      <form class="mb-6 grid max-w-xl gap-3" data-testid="create-site" @submit.prevent="create">
        <label class="grid gap-1 text-sm font-medium text-gray-900 dark:text-gray-100">Site name
          <input v-model="name" required maxlength="120" class="rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal dark:border-gray-600 dark:bg-gray-800" placeholder="Harbour Food Bank">
        </label>
        <label class="grid gap-1 text-sm font-medium text-gray-900 dark:text-gray-100">Address name
          <input v-model="slug" maxlength="48" pattern="[a-z0-9][a-z0-9-]*" class="rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono font-normal dark:border-gray-600 dark:bg-gray-800" placeholder="harbour" @input="slugTouched = true">
          <span class="font-normal text-gray-500 dark:text-gray-400">Lower-case letters, digits and hyphens. Used in the builder (/s/{{ slug || 'name' }}) and the site's built-in address.</span>
        </label>
        <p v-if="error" class="m-0 text-sm text-red-700 dark:text-red-400">{{ error }}</p>
        <div><FwbButton type="submit" :disabled="busy || !name.trim()">{{ busy ? 'Creating…' : 'Create site' }}</FwbButton></div>
      </form>
      <div v-if="created" class="mb-6 max-w-xl rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm dark:border-emerald-700 dark:bg-emerald-950" data-testid="site-created">
        Site created. <a :href="`/s/${created.slug}/pages`">Open it in the builder</a>.
      </div>
      <h2 class="m-0 mb-2 text-lg font-semibold text-gray-900 dark:text-gray-100">Your sites</h2>
      <ul class="m-0 list-none space-y-1 p-0 text-sm">
        <li v-for="s in sites" :key="s.id"><a :href="s.legacy ? '/pages' : `/s/${s.slug}/pages`">{{ s.name }}</a> <code class="text-xs text-gray-500">{{ s.slug }}</code></li>
        <li v-if="!sites.length" class="text-gray-500">Multisite is not switched on for this builder.</li>
      </ul>
    </template>
  </div>
</template>
