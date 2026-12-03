<script setup lang="ts">
// Domains (multisite, manual mode): the site's addresses, the DNS records to create for a new one, and the changes an
// admin may make. Only a platform operator puts an address live, after checking its DNS.
import { api, ApiError } from '../../utils/api'
import SettingsNav from '../../components/settings/SettingsNav.vue'

definePageMeta({ layout: 'builder' })
interface Domain { id: string; hostname: string; kind: 'builtin' | 'custom'; role: 'primary' | 'redirect'; status: string; reason: string | null; records: { type: string; name: string; value: string; note: string }[] }
interface DomainList { provider: string; editable: boolean; operatorConfirms: boolean; domains: Domain[] }
const { user } = useSession()
const data = ref<DomainList | null>(null)
const hostname = ref('')
const error = ref('')
const busy = ref(false)
const STATUS: Record<string, string> = { active: 'Live', pending: 'Waiting for DNS', verifying: 'Checking', failed: 'Failed' }

async function run(task: () => Promise<DomainList>) {
  busy.value = true
  error.value = ''
  try {
    data.value = await task()
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Something went wrong.'
  } finally {
    busy.value = false
  }
}
const change = (body: Record<string, string>) => run(() => api<DomainList>('/domains', { method: 'POST', body }))
async function add() {
  await change({ change: 'add', hostname: hostname.value })
  if (!error.value) hostname.value = ''
}
const remove = (d: Domain) => confirm(`Remove ${d.hostname}?`) && change({ change: 'remove', id: d.id })
const fail = (d: Domain) => {
  const reason = prompt(`Why did ${d.hostname} fail?`, 'DNS records not found')
  if (reason !== null) change({ change: 'fail', id: d.id, reason })
}
onMounted(() => run(() => api<DomainList>('/domains')))
</script>

<template>
  <div class="sb-page">
    <SettingsNav>
      <template #title>
        <h1 class="m-0 text-2xl font-semibold text-gray-900 dark:text-gray-100">Domains</h1>
      </template>
    </SettingsNav>
    <p v-if="error" class="mb-4 text-sm text-red-700 dark:text-red-400">{{ error }}</p>
    <template v-if="data">
      <p v-if="!data.editable" class="mb-4 max-w-2xl text-gray-600 dark:text-gray-400">This site's address is set in Settings → General.</p>
      <ul class="m-0 mb-6 grid max-w-3xl list-none gap-3 p-0" data-testid="domains">
        <li v-for="d in data.domains" :key="d.id" class="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
          <div class="flex flex-wrap items-center gap-2">
            <strong class="font-mono text-gray-900 dark:text-gray-100">{{ d.hostname }}</strong>
            <span class="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">{{ STATUS[d.status] ?? d.status }}</span>
            <span v-if="d.role === 'primary'" class="rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-800 dark:bg-blue-900 dark:text-blue-200">Primary</span>
            <span v-if="d.kind === 'builtin'" class="text-xs text-gray-500">Built-in address</span>
            <span class="ml-auto flex gap-2" v-if="data.editable">
              <FwbButton v-if="d.status === 'active' && d.role !== 'primary'" size="xs" color="light" :disabled="busy" @click="change({ change: 'primary', id: d.id })">Make primary</FwbButton>
              <FwbButton v-if="d.status !== 'active' && user?.isOperator" size="xs" :disabled="busy" @click="change({ change: 'confirm', id: d.id })">DNS checked: put live</FwbButton>
              <FwbButton v-if="d.status !== 'active' && d.status !== 'failed' && user?.isOperator" size="xs" color="light" :disabled="busy" @click="fail(d)">Mark failed</FwbButton>
              <FwbButton v-if="d.kind === 'custom' && !(d.status === 'active' && d.role === 'primary')" size="xs" color="red" :disabled="busy" @click="remove(d)">Remove</FwbButton>
            </span>
          </div>
          <p v-if="d.reason" class="m-0 mt-1 text-sm text-red-700 dark:text-red-400">{{ d.reason }}</p>
          <table v-if="d.records.length" class="mt-3 w-full text-left text-sm">
            <thead><tr class="text-gray-500"><th class="pr-3">Type</th><th class="pr-3">Name</th><th>Value</th></tr></thead>
            <tbody>
              <tr v-for="r in d.records" :key="r.type + r.name" class="align-top">
                <td class="pr-3 font-mono">{{ r.type }}</td><td class="break-all pr-3 font-mono">{{ r.name }}</td>
                <td class="font-mono"><span class="break-all">{{ r.value }}</span><br><span class="font-sans text-xs text-gray-500">{{ r.note }}</span></td>
              </tr>
            </tbody>
          </table>
          <p v-if="d.records.length && data.operatorConfirms" class="m-0 mt-2 text-xs text-gray-500">Once these records exist, a platform operator checks them and puts the address live.</p>
        </li>
      </ul>
      <form v-if="data.editable" class="flex max-w-xl flex-wrap items-end gap-3" @submit.prevent="add">
        <label class="grid flex-1 gap-1 text-sm font-medium text-gray-900 dark:text-gray-100">Add an address
          <input v-model="hostname" required maxlength="253" placeholder="www.example.org" class="rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono font-normal dark:border-gray-600 dark:bg-gray-800">
        </label>
        <FwbButton type="submit" :disabled="busy || !hostname.trim()">Add</FwbButton>
      </form>
    </template>
  </div>
</template>
