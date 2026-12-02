<script setup lang="ts">
import SettingsNav from '../../components/settings/SettingsNav.vue'

definePageMeta({ layout: 'builder' })
</script>

<template>
  <div class="sb-page">
    <SettingsNav>
      <template #title>
        <h1 class="m-0 text-2xl font-semibold text-gray-900 dark:text-gray-100">Publishing</h1>
      </template>
    </SettingsNav>
    <div class="max-w-2xl space-y-4 text-gray-700 dark:text-gray-300">
      <p class="m-0">Publish is the last gate. Anyone whose role can publish a thing publishes it directly. There is no separate approval step, and the old setting that allowed or blocked self-approval has been removed.</p>
      <ul class="list-disc space-y-2 pl-5">
        <li>Editors can edit drafts. They cannot publish.</li>
        <li>Approvers, admins, and operators can publish pages and site parts. Admins (and operators) publish Brand and Design and page types.</li>
        <li>Custom CSS still needs an admin (or an operator) to go live.</li>
        <li>The assistant cannot publish. An agent still needs the person to confirm before its change goes live, unless its token rules already allow it to publish.</li>
      </ul>
      <p class="m-0">A record of each publish is kept, including who published it.</p>
    </div>
  </div>
</template>
