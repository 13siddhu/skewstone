<script setup lang="ts">
import { ga4SkippedBecauseGtm } from '#shared/settings'
import { api, ApiError } from '../../utils/api'
import { emptyToNull, type SettingsPayload } from '../../utils/settings'
import SettingsNav from '../../components/settings/SettingsNav.vue'

const GA4_SKIPPED_MESSAGE = 'Google Analytics is not loaded separately while Tag Manager is set. Add your GA4 tag inside Tag Manager, or clear the Tag Manager ID.'

definePageMeta({ layout: 'builder' })

const loading = ref(true)
const saving = ref(false)
const error = ref('')
const saved = ref('')
const ga4 = ref('')
const gtm = ref('')
const plausible = ref('')
const cookiebot = ref('')
const consent = ref<'banner' | 'none'>('banner')
const tagsBeforeConsent = ref(false)
const bannerText = ref('')
const ga4Skipped = computed(() => ga4SkippedBecauseGtm({ ga4: ga4.value, gtm: gtm.value }))

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await api<SettingsPayload>('/settings')
    const t = data.settings.tracking
    ga4.value = t.ga4 ?? ''
    gtm.value = t.gtm ?? ''
    plausible.value = t.plausible ?? ''
    cookiebot.value = t.cookiebot ?? ''
    consent.value = t.consent ?? 'banner'
    tagsBeforeConsent.value = t.tagsBeforeConsent ?? false
    bannerText.value = t.bannerText ?? ''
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
      body: { tracking: { ga4: emptyToNull(ga4.value), gtm: emptyToNull(gtm.value), plausible: emptyToNull(plausible.value), cookiebot: emptyToNull(cookiebot.value), consent: consent.value, tagsBeforeConsent: tagsBeforeConsent.value, bannerText: emptyToNull(bannerText.value) } },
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
        <h1 class="m-0 text-2xl font-semibold text-gray-900 dark:text-gray-100">Tracking</h1>
      </template>
    </SettingsNav>
    <p class="mb-6 max-w-2xl text-gray-600 dark:text-gray-400">These IDs are added to the public site when set. Tag Manager can load any script, so only add it if you trust what is in that container. Leave a field blank to turn that tool off.</p>
    <p v-if="loading" class="text-gray-500 dark:text-gray-400">Loading settings…</p>
    <form v-else class="max-w-xl" @submit.prevent="save">
      <FwbAlert v-if="error" type="danger" class="mb-4">{{ error }}</FwbAlert>
      <FwbAlert v-else-if="saved" type="success" class="mb-4">{{ saved }}</FwbAlert>
      <FwbAlert v-if="ga4Skipped" type="warning" class="mb-4">{{ GA4_SKIPPED_MESSAGE }}</FwbAlert>
      <div class="mb-4">
        <FwbInput v-model="ga4" label="Google Analytics 4" placeholder="G-ABC123XYZ" />
        <p v-if="ga4Skipped" class="mt-1 text-sm text-gray-500 dark:text-gray-400">{{ GA4_SKIPPED_MESSAGE }}</p>
      </div>
      <div class="mb-4">
        <FwbInput v-model="gtm" label="Google Tag Manager" placeholder="GTM-ABC1234" />
      </div>
      <div class="mb-4">
        <FwbInput v-model="plausible" label="Plausible domain" placeholder="example.org" />
      </div>
      <div class="mb-6">
        <FwbInput v-model="cookiebot" label="Cookiebot domain group id" />
        <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">A 36-character id from Cookiebot, if you use it for consent.</p>
      </div>
      <fieldset class="mb-4">
        <legend class="mb-2 text-sm font-medium text-gray-900 dark:text-gray-100">Consent for Google tags</legend>
        <label class="mb-1 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"><input v-model="consent" type="radio" value="banner" name="consent" /> Ask visitors first (built-in banner, or Cookiebot if set)</label>
        <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"><input v-model="consent" type="radio" value="none" name="consent" /> Don't ask (no Consent Mode; only where cookie laws don't apply)</label>
        <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">Google Consent Mode starts as denied until a visitor accepts. Plausible is cookieless, so it never needs the banner.</p>
      </fieldset>
      <div v-if="consent === 'banner'" class="mb-4">
        <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"><input v-model="tagsBeforeConsent" type="checkbox" /> Load Google tags before consent (cookieless pings while denied)</label>
      </div>
      <div v-if="consent === 'banner' && !cookiebot" class="mb-6">
        <FwbInput v-model="bannerText" label="Banner wording (optional)" placeholder="We would like to use analytics cookies to see how this site is used. Is that OK?" />
      </div>
      <FwbButton type="submit" :disabled="saving">{{ saving ? 'Saving…' : 'Save' }}</FwbButton>
    </form>
  </div>
</template>
