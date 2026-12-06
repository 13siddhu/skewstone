<script setup lang="ts">
import { DEMO_EMAIL, DEMO_PASSWORD } from '#shared/demo'
import { ApiError } from '../utils/api'

definePageMeta({ layout: 'default' })

const { user, login, loginTotp } = useSession()
const email = ref('')
const password = ref('')
const code = ref('')
const challenge = ref('')
const step = ref<'password' | 'code'>('password')
const error = ref('')
const busy = ref(false)
const route = useRoute()
const demo = ref(false)
const config = useRuntimeConfig()
// A leftover {{...}} placeholder means the process had no site key. Do not load the widget.
const turnstileSiteKey = computed(() => {
  const key = String(config.public.turnstileSiteKey ?? '').trim()
  return key.includes('{{') ? '' : key
})
const turnstileToken = ref('')
const turnstileWidget = ref('')

type TurnstileApi = {
  render: (el: HTMLElement, opts: { sitekey: string; callback: (token: string) => void; 'expired-callback'?: () => void; 'error-callback'?: () => void }) => string
  reset: (id?: string) => void
}

function turnstileApi(): TurnstileApi | undefined {
  return (window as Window & { turnstile?: TurnstileApi }).turnstile
}

function renderTurnstile() {
  const api = turnstileApi()
  const el = document.getElementById('turnstile-widget')
  if (!api || !el || !turnstileSiteKey.value || turnstileWidget.value) return
  turnstileWidget.value = api.render(el, {
    sitekey: turnstileSiteKey.value,
    callback: (token) => {
      turnstileToken.value = token
    },
    'expired-callback': () => {
      turnstileToken.value = ''
    },
    'error-callback': () => {
      turnstileToken.value = ''
    },
  })
}

function loadTurnstile() {
  if (!demo.value || !turnstileSiteKey.value) return
  if (turnstileApi()) {
    renderTurnstile()
    return
  }
  const script = document.createElement('script')
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
  script.async = true
  script.defer = true
  script.onload = () => renderTurnstile()
  document.head.appendChild(script)
}

onMounted(async () => {
  try {
    const status = await $fetch<{ demo: boolean }>('/api/v1/demo/status')
    demo.value = status.demo
    if (status.demo) {
      email.value = DEMO_EMAIL
      password.value = DEMO_PASSWORD
      await nextTick()
      loadTurnstile()
    }
  } catch {
    demo.value = false
  }
  if (user.value) await navigateTo('/pages')
})

function usePasswordStep() {
  step.value = 'password'
  challenge.value = ''
  code.value = ''
  error.value = ''
}

async function submit() {
  error.value = ''
  busy.value = true
  try {
    if (step.value === 'code') {
      await loginTotp(challenge.value, code.value.trim())
    } else {
      const result = await login(email.value.trim(), password.value, turnstileToken.value || undefined)
      if (result.twoFactorRequired) {
        challenge.value = result.challenge
        step.value = 'code'
        code.value = ''
        busy.value = false
        return
      }
    }
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : "That email and password don't match."
    turnstileToken.value = ''
    if (turnstileWidget.value) turnstileApi()?.reset(turnstileWidget.value)
    busy.value = false
    return
  }
  try {
    const next = typeof route.query.next === 'string' && route.query.next.startsWith('/') ? route.query.next : '/pages'
    await navigateTo(next)
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Signed in, but the next screen failed to open.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-slate-50 to-slate-100 p-6 dark:from-gray-950 dark:to-gray-900">
    <div class="mb-6 flex items-center gap-2 text-gray-900 dark:text-white">
      <span class="grid size-9 place-items-center rounded-lg bg-blue-700 text-white shadow-sm"><UiIcon name="globe" :size="20" /></span>
      <span class="text-lg font-semibold tracking-tight">Skewstone</span>
    </div>
    <div class="w-full max-w-md rounded-2xl border border-gray-200/80 bg-white p-8 shadow-xl shadow-gray-900/5 dark:border-gray-800 dark:bg-gray-900">
      <div class="mb-6 flex items-start justify-between gap-3">
        <div>
          <h1 class="mb-1 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white">{{ step === 'code' ? 'Enter your code' : 'Sign in' }}</h1>
          <p class="m-0 text-gray-600 dark:text-gray-400">{{ step === 'code' ? 'Type the 6-digit code from your authenticator app, or a recovery code.' : 'Use your Skewstone account.' }}</p>
          <p v-if="demo" class="m-0 mt-3 text-sm text-gray-600 dark:text-gray-400">Public demo login: <span class="font-medium text-gray-900 dark:text-white">{{ email }}</span> / <span class="font-medium text-gray-900 dark:text-white">skewstone-demo</span>. This password is published on purpose. Each visitor has their own copy, and the demo resets.</p>
        </div>
        <BuilderThemeToggle />
      </div>
      <form class="flex flex-col gap-4" @submit.prevent="submit">
        <FwbInput v-if="step === 'password'" v-model="email" type="email" autocomplete="username" label="Email" required />
        <FwbInput v-if="step === 'password'" v-model="password" type="password" autocomplete="current-password" label="Password" required />
        <label v-else class="grid gap-1 text-sm font-medium text-gray-900 dark:text-gray-100">Authentication code
          <input v-model="code" required autocomplete="one-time-code" inputmode="numeric" data-testid="login-otp" class="rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal tracking-widest dark:border-gray-600 dark:bg-gray-800">
        </label>
        <div v-if="step === 'password' && demo && turnstileSiteKey" id="turnstile-widget"></div>
        <FwbAlert v-if="error" type="danger">{{ error }}</FwbAlert>
        <FwbButton type="submit" class="w-full" :disabled="busy || (step === 'password' && demo && !!turnstileSiteKey && !turnstileToken)">{{ busy ? 'Signing in…' : 'Sign in' }}</FwbButton>
        <button v-if="step === 'code'" type="button" class="text-sm text-gray-600 underline dark:text-gray-400" @click="usePasswordStep">Use a different account</button>
      </form>
    </div>
  </div>
</template>
