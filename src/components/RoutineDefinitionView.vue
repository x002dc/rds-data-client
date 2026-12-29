<script setup lang="ts">
import { CircleAlert, Loader, RefreshCw, SquareFunction, Workflow } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { routineFullName, type RoutineEntry } from "@/lib/catalog";
import { msg } from "@/lib/i18n";
import type { RoutineDefinition } from "@/lib/routineDefinition";
import type { Load } from "@/lib/tree";

/** 関数・プロシージャの定義のタブの中身。引数・戻り値・CREATE 文を上から順に並べる。 */
defineProps<{
  routine: RoutineEntry;
  /** 接続先の名前とデータベース（見出しに出す）。 */
  location: string;
  load: Load<RoutineDefinition>;
}>();
const emit = defineEmits<{ reload: [] }>();
</script>

<template>
  <div class="definition">
    <header class="head">
      <SquareFunction v-if="routine.kind === 'function'" class="size-4 shrink-0 text-muted-foreground" />
      <Workflow v-else class="size-4 shrink-0 text-muted-foreground" />
      <h2 class="title">{{ routineFullName(routine) }}</h2>
      <span class="kind">{{ msg.definition.routine[routine.kind] }}</span>
      <span class="location">{{ location }}</span>
      <Button
        variant="outline"
        size="xs"
        class="ml-auto"
        :disabled="load.status === 'loading'"
        :title="msg.definition.routine.reload"
        @click="emit('reload')"
      >
        <Loader v-if="load.status === 'loading'" class="animate-spin" />
        <RefreshCw v-else />{{ msg.common.reload }}
      </Button>
    </header>

    <p v-if="load.status === 'loading'" class="note">{{ msg.common.loading }}</p>

    <div v-else-if="load.status === 'error'" class="error" role="alert">
      <CircleAlert class="size-4 shrink-0" />
      <div class="min-w-0">
        <p v-if="load.error.hint" class="hint">{{ load.error.hint }}</p>
        <p class="message">{{ load.error.message }}</p>
      </div>
    </div>

    <template v-else>
      <section>
        <h3>{{ msg.definition.routine.parameters(load.value.parameters.length) }}</h3>
        <p v-if="load.value.parameters.length === 0" class="note">{{ msg.definition.routine.noParameters }}</p>
        <table v-else>
          <thead>
            <tr>
              <th class="num">#</th>
              <th>{{ msg.definition.name }}</th>
              <th>{{ msg.definition.kind }}</th>
              <th>{{ msg.definition.type }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(p, i) in load.value.parameters" :key="i">
              <td class="num">{{ i + 1 }}</td>
              <td class="name" :class="{ empty: !p.name }">{{ p.name || msg.definition.routine.noName }}</td>
              <td class="mono">{{ p.mode }}</td>
              <td class="mono">{{ p.type }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section v-if="routine.kind === 'function'">
        <h3>{{ msg.definition.routine.returns }}</h3>
        <p class="mono">{{ load.value.returns ?? msg.definition.routine.unknown }}</p>
      </section>

      <section>
        <h3>{{ msg.definition.ddl }}</h3>
        <p v-if="load.value.ddlNote" class="note">{{ msg.definition.routine[load.value.ddlNote] }}</p>
        <pre v-if="load.value.ddl" class="ddl">{{ load.value.ddl }}</pre>
      </section>
    </template>
  </div>
</template>

<style scoped src="../styles/definition.css"></style>
