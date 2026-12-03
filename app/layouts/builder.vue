<script setup lang="ts">
import { stripSite } from '../utils/site-scope'
const route = useRoute()
// The page and site-part editors use the full width; the sidebar folds to an icon rail.
const path = computed(() => stripSite(route.path))
const isEditor = computed(() => (/^\/pages\/[^/]+$/.test(path.value) && !['/pages/new-assistant', '/pages/bin'].includes(path.value)) || /^\/site-parts\/[^/]+$/.test(path.value) || path.value === '/sections')
</script>

<template>
  <BuilderAppShell :editor="isEditor">
    <slot />
  </BuilderAppShell>
</template>
