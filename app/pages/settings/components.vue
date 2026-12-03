<script setup lang="ts">
// Section types moved to the main menu (Spencer, 3 Dec 2026). Old links land on the new page, on the same site.
definePageMeta({ layout: 'builder' })
const route = useRoute()
const site = typeof route.params.site === 'string' ? route.params.site : null
await navigateTo(site ? `/s/${site}/sections` : '/sections', { replace: true })
</script>

<template>
  <div />
</template>
