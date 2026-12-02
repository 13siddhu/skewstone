<script setup lang="ts">
import { emptyRule, SITE_PART_OPTIONS, type ActionInfo, type RuleDraft } from '../../../utils/agents'

const rules = defineModel<RuleDraft[]>({ required: true })
defineProps<{ actions: ActionInfo[] }>()

function add() {
  rules.value = [...rules.value, emptyRule()]
}
function remove(index: number) {
  rules.value = rules.value.filter((_, i) => i !== index)
}
function toggle(list: string[], key: string, on: boolean) {
  const at = list.indexOf(key)
  if (on && at < 0) list.push(key)
  if (!on && at >= 0) list.splice(at, 1)
}
</script>

<template>
  <div>
    <p v-if="!rules.length" class="mb-3 text-sm text-gray-600 dark:text-gray-400">No limits. The token can do whatever its owner can do in the builder, and publish it. Add a limit only to narrow that.</p>
    <ol class="m-0 mb-3 list-none space-y-3 p-0">
      <li v-for="(rule, index) in rules" :key="index" class="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 p-3" :data-testid="`rule-${index}`">
        <div class="mb-3 flex flex-wrap items-end gap-3">
          <div class="min-w-[12rem] flex-1"><FwbInput v-model="rule.label" label="What this rule stops" placeholder="Take links down" /></div>
          <FwbButton color="light" size="sm" type="button" @click="remove(index)">Remove rule</FwbButton>
        </div>
        <fieldset class="mb-3 min-w-0 border-0 p-0">
          <legend class="mb-1 text-sm font-medium text-gray-900 dark:text-gray-100">Kinds of change</legend>
          <label class="mb-1 flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200"><input v-model="rule.allActions" type="checkbox" class="rounded border-gray-300 dark:border-gray-600" /> Every kind of change</label>
          <div v-if="!rule.allActions" class="grid gap-1 sm:grid-cols-2">
            <label v-for="a in actions" :key="a.key" class="flex items-start gap-2 text-sm text-gray-800 dark:text-gray-200">
              <input type="checkbox" class="mt-0.5 rounded border-gray-300 dark:border-gray-600" :checked="rule.actions.includes(a.key)" @change="toggle(rule.actions, a.key, ($event.target as HTMLInputElement).checked)" />
              <span>{{ a.label }}</span>
            </label>
          </div>
        </fieldset>
        <div class="mb-3 grid gap-3 sm:grid-cols-2">
          <FwbInput v-model="rule.pagePaths" label="Only these pages" placeholder="/privacy, /legal/*  (blank = any page)" />
          <FwbInput v-model="rule.pageTemplates" label="Only these page types" placeholder="legal  (blank = any type)" />
        </div>
        <fieldset class="mb-3 min-w-0 border-0 p-0">
          <legend class="mb-1 text-sm font-medium text-gray-900 dark:text-gray-100">Or these site-wide parts</legend>
          <div class="flex flex-wrap gap-4">
            <label v-for="p in SITE_PART_OPTIONS" :key="p.key" class="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
              <input type="checkbox" class="rounded border-gray-300 dark:border-gray-600" :checked="rule.siteParts.includes(p.key)" @change="toggle(rule.siteParts, p.key, ($event.target as HTMLInputElement).checked)" />
              {{ p.label }}
            </label>
          </div>
        </fieldset>
      </li>
    </ol>
    <FwbButton color="light" size="sm" type="button" @click="add">Add a limit</FwbButton>
  </div>
</template>
