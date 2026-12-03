<script setup lang="ts">
// Accept an invite: the link is /invite#token=… (the token stays in the fragment, out of logs). Choose a name and
// password, then sign in. Works for site #1 invites and for multisite invites held in install.db.
import { api, ApiError } from '../utils/api'

definePageMeta({ layout: 'default' })
const token = ref('')
const name = ref('')
const password = ref('')
const error = ref('')
const done = ref(false)
const busy = ref(false)
onMounted(() => {
  token.value = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''
  if (token.value) history.replaceState(null, '', window.location.pathname)
})

async function accept() {
  busy.value = true
  error.value = ''
  try {
    await api('/auth/invite/accept', { method: 'POST', body: { token: token.value, name: name.value, password: password.value } })
    done.value = true
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Something went wrong. Try the link again.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-slate-50 to-slate-100 p-6 dark:from-gray-950 dark:to-gray-900">
    <div class="w-full max-w-md rounded-2xl border border-gray-200/80 bg-white p-8 shadow-xl shadow-gray-900/5 dark:border-gray-800 dark:bg-gray-900" data-testid="invite-accept">
      <h1 class="mb-1 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white">Set up your account</h1>
      <template v-if="done">
        <p class="text-gray-600 dark:text-gray-400">You're all set.</p>
        <NuxtLink to="/login" class="font-medium text-blue-700 dark:text-blue-300">Sign in</NuxtLink>
      </template>
      <p v-else-if="!token" class="text-gray-600 dark:text-gray-400">This link is missing its code. Open the link from your invite again, or ask for a new one.</p>
      <form v-else class="grid gap-3" @submit.prevent="accept">
        <p class="m-0 text-gray-600 dark:text-gray-400">Choose the name people will see and a password of at least 12 characters.</p>
        <label class="grid gap-1 text-sm font-medium text-gray-900 dark:text-gray-100">Your name
          <input v-model="name" required maxlength="100" autocomplete="name" class="rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal dark:border-gray-600 dark:bg-gray-800">
        </label>
        <label class="grid gap-1 text-sm font-medium text-gray-900 dark:text-gray-100">Password
          <input v-model="password" type="password" required minlength="12" maxlength="200" autocomplete="new-password" class="rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal dark:border-gray-600 dark:bg-gray-800">
        </label>
        <p v-if="error" class="m-0 text-sm text-red-700 dark:text-red-400">{{ error }}</p>
        <div><FwbButton type="submit" :disabled="busy">{{ busy ? 'Saving…' : 'Save and continue' }}</FwbButton></div>
      </form>
    </div>
  </div>
</template>
