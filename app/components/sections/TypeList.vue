<script setup lang="ts">
// Left pane: every section type, grouped. Emits the type to open.
import { groupSectionTypes, hasSiteSettings, type SectionTypeItem } from '../../utils/section-types'

const props = defineProps<{ items: SectionTypeItem[]; selected: string | null }>()
defineEmits<{ select: [type: string] }>()
const groups = computed(() => groupSectionTypes(props.items))
</script>

<template>
  <nav class="space-y-4 p-3" aria-label="Section types">
    <div v-for="[group, rows] in groups" :key="group">
      <h2 class="m-0 mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{{ group }}</h2>
      <ul class="m-0 list-none space-y-0.5 p-0">
        <li v-for="row in rows" :key="row.type">
          <button
            type="button"
            data-testid="component-type"
            class="w-full rounded px-2 py-1 text-left text-sm"
            :class="row.type === selected ? 'bg-blue-100 font-semibold text-blue-900 dark:bg-blue-900/40 dark:text-blue-100' : 'text-gray-800 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800'"
            :aria-current="row.type === selected ? 'true' : undefined"
            @click="$emit('select', row.type)"
          >
            {{ row.label }}<span v-if="hasSiteSettings(row)" class="ml-1 text-xs text-gray-500" title="Has site settings">•</span>
          </button>
        </li>
      </ul>
    </div>
  </nav>
</template>
