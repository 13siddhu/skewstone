<script setup lang="ts">
// Your account: for now, your own AI access (tokens that act as you, with your role).
import TwoFactor from '../components/account/TwoFactor.vue'
import AiAccess from '../components/users/AiAccess.vue'

definePageMeta({ layout: 'builder' })
const { user } = useSession()
</script>

<template>
  <div class="sb-page max-w-3xl">
    <h1 class="m-0 mb-1 text-2xl font-semibold text-gray-900 dark:text-gray-100">Your account</h1>
    <p v-if="user" class="mb-6 text-gray-600 dark:text-gray-400">{{ user.name }} · {{ user.email }}</p>
    <TwoFactor />
    <h2 class="m-0 mb-2 text-lg font-semibold text-gray-900 dark:text-gray-100">AI access</h2>
    <AiAccess v-if="user" :user-id="user.id" :user-name="user.name" />
  </div>
</template>
