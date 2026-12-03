<script setup lang="ts">
// Right pane: the type's CSS and its defaults for new sections, and Save. The page owns loading and saving.
import type { SectionTypeItem } from '../../utils/section-types'

defineProps<{ item: SectionTypeItem; busy: boolean; notice: string; errors: string[] }>()
const css = defineModel<string>('css', { required: true })
const defaults = defineModel<string>('defaults', { required: true })
defineEmits<{ save: []; edit: [] }>()
</script>

<template>
  <form class="space-y-4 p-4" @submit.prevent="$emit('save')">
    <h2 class="m-0 text-lg font-semibold text-gray-900 dark:text-gray-100">{{ item.label }} <code class="text-sm font-normal text-gray-500">{{ item.type }}</code></h2>
    <FwbAlert v-if="notice" type="success">{{ notice }}</FwbAlert>
    <ul v-if="errors.length" class="m-0 list-none space-y-1 p-0" data-testid="component-errors">
      <li v-for="message in errors" :key="message" class="text-sm text-red-700 dark:text-red-400">{{ message }}</li>
    </ul>
    <label class="block text-sm text-gray-800 dark:text-gray-200">
      CSS for every {{ item.label }} section
      <textarea v-model="css" data-testid="component-css" rows="12" spellcheck="false" class="mt-1 block w-full rounded-lg border border-gray-300 p-2 font-mono text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" @input="$emit('edit')" />
    </label>
    <label class="block text-sm text-gray-800 dark:text-gray-200">
      Defaults for new sections (JSON, checked against the section's fields)
      <textarea v-model="defaults" data-testid="component-defaults" rows="6" spellcheck="false" class="mt-1 block w-full rounded-lg border border-gray-300 p-2 font-mono text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" @input="$emit('edit')" />
    </label>
    <p class="m-0 text-xs text-gray-500 dark:text-gray-400">Fields: {{ Object.keys(item.sample).join(', ') || 'none' }}. Existing sections keep what they have.</p>
    <FwbButton type="submit" data-testid="component-save" :disabled="busy">Save</FwbButton>
  </form>
</template>
