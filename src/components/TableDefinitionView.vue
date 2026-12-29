<script setup lang="ts">
import { CircleAlert, Eye, KeyRound, Loader, RefreshCw, Sheet } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import type { TableEntry } from "@/lib/catalog";
import { msg } from "@/lib/i18n";
import type { TableDefinition } from "@/lib/tableDefinition";
import type { Load } from "@/lib/tree";

/** テーブル定義のタブの中身。カラム・インデックス・外部キー・CREATE 文を上から順に並べる。 */
defineProps<{
  table: TableEntry;
  /** 接続先の名前とデータベース（見出しに出す）。 */
  location: string;
  load: Load<TableDefinition>;
}>();
const emit = defineEmits<{ reload: [] }>();

const tableName = (t: TableEntry) => (t.schema ? `${t.schema}.${t.name}` : t.name);
</script>

<template>
  <div class="definition">
    <header class="head">
      <Eye v-if="table.view" class="size-4 shrink-0 text-muted-foreground" />
      <Sheet v-else class="size-4 shrink-0 text-muted-foreground" />
      <h2 class="title">{{ tableName(table) }}</h2>
      <span v-if="table.view" class="kind">{{ msg.definition.table.view }}</span>
      <span class="location">{{ location }}</span>
      <Button
        variant="outline"
        size="xs"
        class="ml-auto"
        :disabled="load.status === 'loading'"
        :title="msg.definition.table.reload"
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
        <h3>{{ msg.definition.table.columns(load.value.columns.length) }}</h3>
        <table>
          <thead>
            <tr>
              <th class="num">#</th>
              <th>{{ msg.definition.name }}</th>
              <th>{{ msg.definition.type }}</th>
              <th>NULL</th>
              <th>{{ msg.definition.table.default }}</th>
              <th>{{ msg.definition.table.extra }}</th>
              <th>{{ msg.definition.table.comment }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(c, i) in load.value.columns" :key="c.name">
              <td class="num">{{ i + 1 }}</td>
              <td class="name">
                <KeyRound v-if="c.primaryKey" class="pk" :aria-label="msg.definition.table.primaryKey" />
                <span :title="c.primaryKey ? msg.definition.table.primaryKey : undefined">{{ c.name }}</span>
              </td>
              <td class="mono">{{ c.type }}</td>
              <td>{{ c.nullable ? msg.definition.table.nullable : msg.definition.table.notNullable }}</td>
              <td class="mono" :class="{ empty: c.default === null }">{{ c.default ?? msg.definition.table.noDefault }}</td>
              <td class="mono">{{ c.extra }}</td>
              <td>{{ c.comment }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h3>{{ msg.definition.table.indexes(load.value.indexes.length) }}</h3>
        <p v-if="load.value.indexes.length === 0" class="note">{{ msg.definition.table.noIndexes }}</p>
        <table v-else>
          <thead>
            <tr>
              <th>{{ msg.definition.name }}</th>
              <th>{{ msg.definition.table.column }}</th>
              <th>{{ msg.definition.kind }}</th>
              <th>{{ msg.definition.table.method }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ix in load.value.indexes" :key="ix.name">
              <td class="name">{{ ix.name }}</td>
              <td class="mono">{{ ix.columns }}</td>
              <td>{{ ix.primary ? msg.definition.table.primaryKey : ix.unique ? msg.definition.table.unique : "" }}</td>
              <td class="mono">{{ ix.method }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h3>{{ msg.definition.table.foreignKeys(load.value.foreignKeys.length) }}</h3>
        <p v-if="load.value.foreignKeys.length === 0" class="note">{{ msg.definition.table.noForeignKeys }}</p>
        <table v-else>
          <thead>
            <tr>
              <th>{{ msg.definition.name }}</th>
              <th>{{ msg.definition.table.column }}</th>
              <th>{{ msg.definition.table.references }}</th>
              <th>{{ msg.definition.table.onUpdate }}</th>
              <th>{{ msg.definition.table.onDelete }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="fk in load.value.foreignKeys" :key="fk.name">
              <td class="name">{{ fk.name }}</td>
              <td class="mono">{{ fk.columns }}</td>
              <td class="mono">{{ fk.refTable }}({{ fk.refColumns }})</td>
              <td class="mono">{{ fk.onUpdate }}</td>
              <td class="mono">{{ fk.onDelete }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h3>{{ msg.definition.ddl }}</h3>
        <p v-if="load.value.ddlNote" class="note">{{ msg.definition.table[load.value.ddlNote] }}</p>
        <pre class="ddl">{{ load.value.ddl }}</pre>
      </section>
    </template>
  </div>
</template>

<style scoped src="../styles/definition.css"></style>

<style scoped>
/* 主キーの印 */
.pk {
  display: inline;
  width: 12px;
  height: 12px;
  margin-right: 4px;
  vertical-align: -1px;
  color: var(--warning);
}
</style>
