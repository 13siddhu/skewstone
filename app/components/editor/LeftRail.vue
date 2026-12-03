<script setup lang="ts">
import { blockCatalog, blockLabel, groupCatalog, pluginTrust } from '../../utils/block-fields'
import AssistantPanel from './AssistantPanel.vue'
import type { LeftTab, PageEditor } from '../../utils/page-editor'
import type { useAssistant } from '../../composables/useAssistant'

const props = defineProps<{ editor: PageEditor; assistant: ReturnType<typeof useAssistant>; overlay?: boolean }>()
const emit = defineEmits<{ close: [] }>()

const tabs: { id: LeftTab; label: string }[] = [
  { id: 'assistant', label: 'Assistant' },
  { id: 'add', label: 'Add' },
  { id: 'outline', label: 'Outline' },
]

const catalog = computed(() => {
  const allowed = new Set(props.editor.allowedTypes)
  return groupCatalog(blockCatalog().filter((b) => allowed.has(b.type)))
})

// Collapsed Add-panel headings, remembered in this browser.
const COLLAPSED_KEY = 'sb-add-collapsed'
const collapsed = ref<Set<string>>(new Set())
onMounted(() => {
  try {
    collapsed.value = new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as string[])
  } catch {
    collapsed.value = new Set()
  }
})
function onToggle(group: string, event: Event) {
  const next = new Set(collapsed.value)
  if ((event.target as HTMLDetailsElement).open) next.delete(group)
  else next.add(group)
  collapsed.value = next
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]))
  } catch {}
}

function onOutlineKey(event: KeyboardEvent, id: string, index: number) {
  if (event.altKey && event.key === 'ArrowUp') {
    event.preventDefault()
    props.editor.moveSection(id, index - 1)
  }
  if (event.altKey && event.key === 'ArrowDown') {
    event.preventDefault()
    props.editor.moveSection(id, index + 1)
  }
}
</script>

<template>
  <aside
    class="h-full min-h-0 flex-col border-r border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800"
    :class="[
      overlay ? 'fixed inset-y-0 left-0 z-40 flex w-72 max-w-[85vw] shadow-xl' : 'hidden md:flex',
      !overlay && (editor.railCollapsed ? 'w-14' : 'w-72'),
    ]"
  >
    <div class="flex items-center gap-1 border-b border-gray-200 dark:border-gray-700 p-1">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        class="flex-1 rounded-md px-2 py-2 text-sm"
        :class="editor.leftTab === tab.id ? 'bg-gray-100 dark:bg-gray-800 font-semibold text-gray-900 dark:text-gray-100' : 'text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800'"
        :title="tab.label"
        :aria-current="editor.leftTab === tab.id ? 'page' : undefined"
        @click="editor.setLeftTab(tab.id)"
      >
        <span :class="{ 'sr-only': editor.railCollapsed }">{{ tab.label }}</span>
        <span v-if="editor.railCollapsed" aria-hidden="true">{{ tab.label[0] }}</span>
      </button>
    </div>

    <div v-if="!editor.railCollapsed" class="min-h-0 flex-1 overflow-y-auto p-3">
      <div v-if="editor.leftTab === 'assistant'" class="flex h-full min-h-0 flex-col">
        <AssistantPanel :assistant="assistant" />
      </div>

      <div v-else-if="editor.leftTab === 'add'">
        <p class="mb-3 text-sm text-gray-600 dark:text-gray-400">Add a section to this {{ editor.templateLabel.toLowerCase() }} page.</p>
        <details v-for="[category, items] in catalog" :key="category" class="mb-3" :open="!collapsed.has(category)" data-testid="add-group" @toggle="onToggle(category, $event)">
          <summary class="mb-1 cursor-pointer select-none rounded px-1 py-1 text-xs font-semibold uppercase tracking-wide text-gray-500 hover:bg-gray-50 dark:text-gray-400 dark:hover:bg-gray-800">{{ category }} <span class="font-normal normal-case text-gray-400">({{ items.length }})</span></summary>
          <button
            v-for="item in items"
            :key="item.type"
            type="button"
            class="mb-1 block w-full rounded-md px-3 py-2 text-left text-sm text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
            @click="editor.addSection(item.type, editor.selectedId)"
          >
            <span class="flex flex-wrap items-center gap-2">
              <span>{{ item.label }}</span>
              <span v-if="item.plugin" class="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium text-gray-600 dark:bg-gray-700 dark:text-gray-300">Plugin</span>
              <span v-if="item.trust" class="text-xs text-gray-500 dark:text-gray-400">{{ item.trust }}</span>
            </span>
          </button>
        </details>
      </div>

      <div v-else>
        <p v-if="!editor.doc.blocks.length" class="text-sm text-gray-500 dark:text-gray-400">No sections yet. Add one from the Add tab.</p>
        <ol class="m-0 list-none p-0">
          <li v-for="(block, index) in editor.doc.blocks" :key="block.id">
            <button
              type="button"
              class="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm"
              :class="editor.selectedId === block.id ? 'bg-blue-50 dark:bg-blue-950 font-medium text-blue-900' : 'text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800'"
              @click="editor.select(block.id); if (overlay) emit('close')"
              @keydown="onOutlineKey($event, block.id, index)"
            >
              <span class="flex min-w-0 items-center gap-2">
                <span class="min-w-0 truncate">{{ index + 1 }}. {{ blockLabel(block.type) }}</span>
                <span v-if="block.type.includes('/')" class="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium text-gray-600 dark:bg-gray-700 dark:text-gray-300">Plugin</span>
              </span>
              <span class="flex shrink-0 items-center gap-2">
                <span v-if="pluginTrust(block.type)" class="text-xs text-gray-500 dark:text-gray-400">{{ pluginTrust(block.type) }}</span>
                <span v-if="block.css?.trim()" class="font-mono text-xs text-gray-500 dark:text-gray-400">
                <span aria-hidden="true">{ }</span>
                  <span class="sr-only">Has custom CSS</span>
                </span>
              </span>
            </button>
            <div v-if="editor.selectedId === block.id" class="mb-1 flex justify-end gap-1 px-2">
              <button type="button" class="text-xs text-gray-600 dark:text-gray-400 hover:underline" :disabled="index === 0" @click="editor.moveSection(block.id, index - 1)">Up</button>
              <button type="button" class="text-xs text-gray-600 dark:text-gray-400 hover:underline" :disabled="index === editor.doc.blocks.length - 1" @click="editor.moveSection(block.id, index + 1)">Down</button>
            </div>
          </li>
        </ol>
      </div>
    </div>

    <button
      v-if="overlay"
      type="button"
      class="border-t border-gray-200 dark:border-gray-700 px-3 py-2 text-xs text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800"
      @click="emit('close')"
    >
      Close
    </button>
    <button v-else type="button" class="border-t border-gray-200 dark:border-gray-700 px-3 py-2 text-xs text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800" @click="editor.toggleRail()">
      {{ editor.railCollapsed ? '»' : '« Hide' }}
    </button>
  </aside>
</template>
