<script setup lang="ts">
// Middle pane: one section of the type drawn by the real renderer, with a full-screen toggle. Uses the browser
// Fullscreen API (Esc exits); where that is unavailable the page hides the side panes instead (Esc exits too).
import RenderedPage from '../preview/RenderedPage.vue'
import type { Device } from '../../utils/page-editor'

defineProps<{ payload: Record<string, unknown> | null }>()
const expanded = defineModel<boolean>('expanded', { default: false })
const pane = ref<HTMLElement | null>(null)
const device = ref<Device>('desktop')

async function toggle() {
  if (document.fullscreenElement) return void (await document.exitFullscreen())
  if (expanded.value) return void (expanded.value = false)
  if (pane.value?.requestFullscreen) {
    try {
      return void (await pane.value.requestFullscreen())
    } catch {
      // Fall through to hiding the side panes.
    }
  }
  expanded.value = true
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && expanded.value) expanded.value = false
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <section ref="pane" class="flex min-h-0 min-w-0 flex-1 flex-col bg-gray-100 dark:bg-gray-950" aria-label="Preview">
    <div class="flex items-center gap-1 border-b border-gray-200 bg-white px-3 py-1.5 dark:border-gray-800 dark:bg-gray-900">
      <button v-for="d in (['desktop', 'tablet', 'mobile'] as const)" :key="d" type="button" class="grid size-8 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800" :class="device === d ? 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100' : ''" :title="d" :aria-pressed="device === d" @click="device = d">
        <UiIcon :name="d === 'mobile' ? 'phone' : d" :size="16" />
      </button>
      <button type="button" data-testid="preview-fullscreen" class="ml-auto rounded-lg px-2 py-1 text-sm text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800" @click="toggle">
        {{ expanded ? 'Exit full screen' : 'Full screen' }}
      </button>
    </div>
    <div class="min-h-0 flex-1">
      <RenderedPage v-if="payload" endpoint="/preview/component" :payload="payload" :device="device" :selectable="false" :gutter="24" />
    </div>
  </section>
</template>
