<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { CircleAlert, CircleHelp, History, Search, Star, Trash2 } from "@lucide/vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { language, msg } from "@/lib/i18n";
import { filterHistory, HISTORY_LIMIT, outcomeText, type HistoryEntry } from "@/lib/history";
import { useModalDialog } from "@/composables/useModalDialog";

/**
 * SQL の実行履歴のダイアログ。履歴を選ぶと、その SQL でエディタの中身を置き換える（実行はしない）。
 */
const props = defineProps<{
  open: boolean;
  /** 新しい順の履歴。 */
  entries: HistoryEntry[];
  /** 今のタブのエディタに SQL が書いてある（選んだときに、置き換えてよいかを確かめる）。 */
  editorHasSql: boolean;
  /** 端末の保存領域が足りず、履歴を保存できなかった。 */
  saveFailed: boolean;
  /** お気に入りに登録してある SQL（☆ を塗りつぶして見せる）。 */
  favoriteSqls: ReadonlySet<string>;
}>();
const emit = defineEmits<{
  /** 選んだ履歴の SQL でエディタの中身を置き換える。 */
  insert: [sql: string];
  /** 履歴をすべて消す。 */
  clear: [];
  /** 選んだ履歴の SQL をお気に入りに登録する（名前を付けるダイアログを開く）。 */
  favorite: [sql: string];
  close: [];
  /** ダイアログが閉じ終わった（フォーカスを移すのはこのあと）。 */
  closed: [];
}>();

const searchInput = ref<HTMLInputElement | null>(null);
const query = ref("");
/** 「すべて消す」を押して、確認を出している。 */
const confirmingClear = ref(false);
/** 選んだ履歴。エディタの SQL を置き換えてよいかの確認を出している。 */
const confirmingReplace = ref<HistoryEntry | null>(null);
/** 確認の「やめる」。確認を出したら、ここにフォーカスを移す（キーボードで一覧をたどらずに答えられるように）。 */
const cancelButton = ref<{ $el: HTMLElement } | null>(null);
/** 確認を出す前にフォーカスがあった要素。「やめる」で確認を閉じたら、ここに戻す。 */
let returnFocus: HTMLElement | null = null;

async function showConfirm(show: () => void) {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  show();
  await nextTick();
  cancelButton.value?.$el.focus();
}

async function cancelConfirm() {
  confirmingReplace.value = null;
  confirmingClear.value = false;
  await nextTick();
  returnFocus?.focus();
  returnFocus = null;
}

useModalDialog(
  "dialog",
  () => props.open,
  () => {
    query.value = "";
    confirmingClear.value = false;
    confirmingReplace.value = null;
    searchInput.value?.focus();
  },
);

const shown = computed(() => filterHistory(props.entries, query.value));

const dateFormat = computed(() => new Intl.DateTimeFormat(language.value, { dateStyle: "short", timeStyle: "medium" }));
function formatAt(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : dateFormat.value.format(date);
}

function choose(entry: HistoryEntry) {
  if (entry.truncated) return;
  if (props.editorHasSql) {
    void showConfirm(() => {
      confirmingClear.value = false;
      confirmingReplace.value = entry;
    });
  } else {
    emit("insert", entry.sql);
  }
}

function replace() {
  const entry = confirmingReplace.value;
  confirmingReplace.value = null;
  if (entry) emit("insert", entry.sql);
}

function askClear() {
  void showConfirm(() => {
    confirmingReplace.value = null;
    confirmingClear.value = true;
  });
}

async function clearAll() {
  confirmingClear.value = false;
  returnFocus = null;
  emit("clear");
  // 押したボタンが消え、「履歴をすべて消す」も使えなくなるので、検索欄にフォーカスを移す
  await nextTick();
  searchInput.value?.focus();
}
</script>

<template>
  <dialog
    ref="dialog"
    class="app-dialog list-dialog w-[min(820px,92vw)]"
    aria-labelledby="history-title"
    @cancel.prevent="emit('close')"
    @close="emit('closed')"
  >
    <h2 id="history-title" class="flex items-center gap-2 text-base font-semibold">
      <History class="size-5" />
      {{ msg.history.title }}
      <span class="text-xs font-normal text-muted-foreground">{{ msg.history.limit(HISTORY_LIMIT) }}</span>
    </h2>
    <p v-if="saveFailed" class="save-failed">
      <CircleAlert class="size-4 shrink-0" />
      {{ msg.history.saveFailed }}
    </p>

    <div class="search">
      <Search class="search-icon" />
      <input
        ref="searchInput"
        v-model="query"
        type="text"
        :placeholder="msg.history.filter"
        :aria-label="msg.history.filter"
      />
    </div>

    <p v-if="entries.length === 0" class="note">{{ msg.history.empty }}</p>
    <p v-else-if="shown.length === 0" class="note">{{ msg.history.noMatch }}</p>
    <ul v-else class="list">
      <li v-for="e in shown" :key="e.id">
        <button
          type="button"
          class="item"
          :disabled="e.truncated"
          :class="{ selected: confirmingReplace?.id === e.id }"
          :title="e.truncated ? msg.history.truncatedInsert : msg.common.insertSql"
          @click="choose(e)"
        >
          <span class="meta">
            <span>{{ formatAt(e.at) }}</span>
            <Badge v-if="e.target.production" variant="destructive" class="h-4 px-1.5 text-[10px]">{{ msg.common.production }}</Badge>
            <span class="where">{{ e.target.connectionName }} / {{ e.target.database || msg.common.noDatabase }}</span>
            <span v-if="e.outcome.ok" class="outcome">{{ outcomeText(e.outcome) }}</span>
            <span
              v-else-if="e.outcome.uncertain"
              class="outcome uncertain"
              :title="msg.history.uncertainTitle"
            >
              <CircleHelp class="size-3.5" />{{ outcomeText(e.outcome) }}
            </span>
            <span v-else class="outcome failed"><CircleAlert class="size-3.5" />{{ outcomeText(e.outcome) }}</span>
          </span>
          <code class="sql">{{ e.sql }}</code>
          <span v-if="e.truncated" class="note">{{ msg.history.truncated }}</span>
        </button>
        <span class="row-actions">
          <Button
            variant="ghost"
            size="icon-sm"
            :disabled="e.truncated"
            :aria-label="favoriteSqls.has(e.sql) ? msg.history.addFavoriteAgain : msg.history.addFavorite"
            :title="
              e.truncated
                ? msg.history.truncatedFavorite
                : favoriteSqls.has(e.sql)
                  ? msg.history.addFavoriteAgainTitle
                  : msg.history.addFavorite
            "
            @click="emit('favorite', e.sql)"
          >
            <Star :class="{ starred: favoriteSqls.has(e.sql) }" />
          </Button>
        </span>
      </li>
    </ul>

    <!-- 確認文はボタンの上の行に置く（狭い画面でも、文が細く折り返されたりボタンが分かれたりしないように） -->
    <div class="mt-4 flex flex-wrap items-center justify-end gap-2">
      <template v-if="confirmingReplace">
        <span class="basis-full text-sm font-semibold">{{ msg.common.replaceSql }}</span>
        <Button ref="cancelButton" variant="outline" @click="cancelConfirm">{{ msg.common.back }}</Button>
        <Button @click="replace">{{ msg.common.replace }}</Button>
      </template>
      <template v-else-if="confirmingClear">
        <span class="basis-full text-sm font-semibold text-destructive">{{ msg.history.confirmClear }}</span>
        <Button ref="cancelButton" variant="outline" @click="cancelConfirm">{{ msg.common.back }}</Button>
        <Button variant="destructive" @click="clearAll"><Trash2 />{{ msg.history.clearSubmit }}</Button>
      </template>
      <template v-else>
        <Button variant="ghost" class="mr-auto" :disabled="entries.length === 0" @click="askClear">
          <Trash2 />{{ msg.history.clear }}
        </Button>
        <Button variant="outline" @click="emit('close')">{{ msg.common.close }}</Button>
      </template>
    </div>
  </dialog>
</template>

<style scoped src="../styles/sql-list-dialog.css"></style>
<style scoped>
.item:disabled {
  cursor: default;
}
.meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
  color: var(--muted-foreground);
}
.item .note {
  margin-top: 0;
  font-size: 11px;
}
.where {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.outcome {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.outcome.failed {
  color: var(--destructive);
}
/* お気に入りに登録済みの ☆ は塗りつぶす（橙は「結果不明」に使っているので、色は変えない） */
.starred {
  color: var(--foreground);
  fill: currentColor;
}
/* 結果が分からないものは、COMMIT 不明と同じ色にする（失敗と見分けられるように） */
.outcome.uncertain {
  color: var(--warning);
  font-weight: 600;
}
</style>
