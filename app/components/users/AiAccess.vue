<script setup lang="ts">
// AI access for one person: their tokens (metadata only), issue, regenerate and revoke. A token acts as the person,
// with their role on this site. The secret shows once, with the MCP setup line.
import { api, ApiError } from '../../utils/api'
import { claudeSnippet, mcpUrl } from '../../utils/ai-access'

const props = defineProps<{ userId: string; userName: string }>()
interface TokenRow { id: string; name: string; prefix: string; access: 'read' | 'draft'; status: string; createdAt: string; lastUsedAt: string | null }
const tokens = ref<TokenRow[]>([])
const secret = ref('')
const error = ref('')
const busy = ref(false)
const { sites } = useSession()
const legacySlug = computed(() => sites.value.find((s) => s.legacy)?.slug ?? null)
const url = computed(() => (import.meta.client ? mcpUrl(window.location.origin, window.location.pathname, legacySlug.value) : ''))
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'never')

async function run(task: () => Promise<unknown>) {
  busy.value = true
  error.value = ''
  try {
    await task()
    tokens.value = (await api<{ tokens: TokenRow[] }>(`/users/${props.userId}/tokens`)).tokens
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Something went wrong.'
  } finally {
    busy.value = false
  }
}
const issue = () => run(async () => (secret.value = (await api<{ secret: string }>(`/users/${props.userId}/tokens`, { method: 'POST', body: {} })).secret))
const regenerate = (t: TokenRow) => confirm(`Make a new secret for "${t.name}"? The old one stops working at once.`) && run(async () => (secret.value = (await api<{ secret: string }>(`/agent/tokens/${t.id}/regenerate`, { method: 'POST' })).secret))
const revoke = (t: TokenRow) => confirm(`Revoke "${t.name}"? Anything using it stops working.`) && run(() => api(`/agent/tokens/${t.id}`, { method: 'DELETE' }))
onMounted(() => run(async () => {}))
</script>

<template>
  <section class="space-y-3" data-testid="ai-access" :aria-label="`AI access for ${userName}`">
    <p class="m-0 text-sm text-gray-600 dark:text-gray-400">A token lets an AI assistant (for example Claude) work on this site as {{ userName }}, with the same role. It stops if they are deactivated.</p>
    <p v-if="error" class="m-0 text-sm text-red-700 dark:text-red-400">{{ error }}</p>
    <div v-if="secret" class="rounded-lg border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-700 dark:bg-emerald-950" data-testid="ai-secret">
      <p class="m-0 mb-1 text-sm font-semibold text-gray-900 dark:text-gray-100">Copy it now: it is shown once.</p>
      <code class="block break-all rounded bg-white p-2 text-xs text-gray-900 dark:bg-gray-900 dark:text-gray-100">{{ claudeSnippet(url, secret) }}</code>
      <FwbButton size="sm" color="light" class="mt-2" @click="secret = ''">I have copied it</FwbButton>
    </div>
    <ul class="m-0 list-none space-y-2 p-0">
      <li v-for="t in tokens" :key="t.id" class="flex flex-wrap items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
        <code>{{ t.prefix }}…</code> <span>{{ t.name }}</span>
        <span class="text-xs text-gray-500">{{ t.access === 'read' ? 'read only' : 'drafts and publish, as their role allows' }} · made {{ when(t.createdAt) }} · last used {{ when(t.lastUsedAt) }}<template v-if="t.status === 'paused'"> · paused</template></span>
        <FwbButton size="xs" color="light" :disabled="busy" @click="regenerate(t)">Regenerate</FwbButton>
        <FwbButton size="xs" color="red" :disabled="busy" @click="revoke(t)">Revoke</FwbButton>
      </li>
      <li v-if="!tokens.length" class="text-sm text-gray-500">No AI tokens.</li>
    </ul>
    <FwbButton size="sm" :disabled="busy" data-testid="ai-issue" @click="issue">Issue a token</FwbButton>
  </section>
</template>
