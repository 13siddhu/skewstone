<script setup lang="ts">
// Right pane: the type's CSS and its defaults for new sections, and Save. The page owns loading and saving.
import type { SectionTypeItem } from '../../utils/section-types'

defineProps<{ item: SectionTypeItem; busy: boolean; notice: string; errors: string[]; canGlass?: boolean }>()
const css = defineModel<string>('css', { required: true })
const defaults = defineModel<string>('defaults', { required: true })
const glassOn = defineModel<boolean>('glassOn', { default: true })
const glassTint = defineModel<string>('glassTint', { default: '' })
defineEmits<{ save: []; edit: [] }>()
</script>

<template>
  <form class="space-y-4 p-4" @submit.prevent="$emit('save')">
    <h2 class="m-0 text-lg font-semibold text-gray-900 dark:text-gray-100">{{ item.label }} <code class="text-sm font-normal text-gray-500">{{ item.type }}</code></h2>
    <FwbAlert v-if="notice" type="success">{{ notice }}</FwbAlert>
    <ul v-if="errors.length" class="m-0 list-none space-y-1 p-0" data-testid="component-errors">
      <li v-for="message in errors" :key="message" class="text-sm text-red-700 dark:text-red-400">{{ message }}</li>
    </ul>
    <fieldset v-if="item.glassKind" class="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700" data-testid="component-glass">
      <legend class="px-1 text-sm font-medium text-gray-800 dark:text-gray-200">Liquid Glass</legend>
      <label class="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
        <input v-model="glassOn" type="checkbox" :disabled="!canGlass" data-testid="component-glass-on" class="rounded border-gray-300 dark:border-gray-600" />
        Glass on {{ item.label }} {{ item.glassKind === 'card' ? 'cards' : item.glassKind === 'lens' ? 'photos' : 'buttons' }} (when glass is on for the site)
      </label>
      <label class="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
        Tint
        <input v-model="glassTint" type="text" placeholder="theme colour" maxlength="7" :disabled="!canGlass" data-testid="component-glass-tint" class="w-28 rounded-lg border border-gray-300 p-1 font-mono text-sm dark:border-gray-600 dark:bg-gray-800" />
        <input type="color" :value="glassTint || '#ffffff'" :disabled="!canGlass" aria-label="Pick a tint" class="h-8 w-10" @input="glassTint = ($event.target as HTMLInputElement).value" />
      </label>
      <p class="m-0 text-xs text-gray-500 dark:text-gray-400"><template v-if="canGlass">Your CSS below always wins over glass. One section can opt out with <code>--sk-glass: off</code> in its own CSS.</template><template v-else>Only an admin can change Liquid Glass.</template></p>
    </fieldset>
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
