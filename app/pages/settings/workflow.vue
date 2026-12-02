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
      <p class="m-0">Access is the only rule. If someone can see and edit a page, a menu or any other part of the site, they can draft it and publish it. There are no approvers and no approval setting.</p>
      <ul class="list-disc space-y-2 pl-5">
        <li>Your role decides what you can edit, and so what you can publish. Publishers and up publish pages. Editors and up also publish page types. Admins (and operators) also publish site parts (header, footer, menus, banner) and Brand and Design.</li>
        <li>Section CSS can be written by anyone who can edit the section. Site-wide CSS is part of Brand and Design, which editors can change. Both are checked when they are written, not when they are published.</li>
        <li>The assistant and agent tokens act as the person they work for, with that person's access and no more. They publish through the same checks as the Publish button. Agents may be given deny rules to narrow them.</li>
        <li>Responsibility sits with the person. Agents are told to show a preview and get a yes before a big change, but nothing enforces it.</li>
      </ul>
      <p class="m-0">A record of each publish is kept, including who published it and how: by hand, the assistant, or an agent token.</p>
    </div>
  </div>
</template>
