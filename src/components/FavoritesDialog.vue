<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { CircleAlert, Pencil, Search, Star, Trash2 } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { msg } from "@/lib/i18n";
import { FAVORITE_NAME_LIMIT, favoriteNameError, filterFavorites, type Favorite } from "@/lib/favorites";
import { useModalDialog } from "@/composables/useModalDialog";

/**
 * SQL のお気に入りのダイアログ。お気に入りを選ぶと、その SQL でエディタの中身を置き換える（実行はしない）。
 * 名前の変更と削除もここでする。
 */
const props = defineProps<{
  open: boolean;
  favorites: Favorite[];
  /** 今のタブのエディタに SQL が書いてある（選んだときに、置き換えてよいかを確かめる）。 */
  editorHasSql: boolean;
  /** 最後の変更（名前の変更・削除）を保存できなかった理由。 */
  error: string | null;
}>();
const emit = defineEmits<{
  /** 選んだお気に入りの SQL でエディタの中身を置き換える。 */
  insert: [sql: string];
  rename: [id: string, name: string];
  remove: [id: string];
  close: [];
  /** ダイアログが閉じ終わった（フォーカスを移すのはこのあと）。 */
  closed: [];
}>();

const searchInput = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);
const query = ref("");
/** 名前を変えているお気に入り。`submitted` は「保存」を押した（それまでは名前の誤りを出さない）。 */
const editing = ref<{ id: string; name: string; submitted: boolean } | null>(null);
const renameInput = ref<HTMLInputElement[]>([]);
/** 選んだお気に入り。エディタの SQL を置き換えてよいかの確認を出している。 */
const confirmingReplace = ref<Favorite | null>(null);
/** 消そうとしているお気に入り。消してよいかの確認を出している。 */
const confirmingRemove = ref<Favorite | null>(null);
/** 確認の「やめる」。確認を出したら、ここにフォーカスを移す（キーボードで一覧をたどらずに答えられるように）。 */
const cancelButton = ref<{ $el: HTMLElement } | null>(null);
/** 確認を出す前にフォーカスがあった要素。「やめる」で確認を閉じたら、ここに戻す。 */
let returnFocus: HTMLElement | null = null;

useModalDialog(
  "dialog",
  () => props.open,
  () => {
    query.value = "";
    editing.value = null;
    confirmingReplace.value = null;
    confirmingRemove.value = null;
    searchInput.value?.focus();
  },
);

const shown = computed(() => filterFavorites(props.favorites, query.value));

async function showConfirm(show: () => void) {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  editing.value = null;
  show();
  await nextTick();
  cancelButton.value?.$el.focus();
}

async function cancelConfirm() {
  confirmingReplace.value = null;
  confirmingRemove.value = null;
  await nextTick();
  returnFocus?.focus();
  returnFocus = null;
}

function choose(favorite: Favorite) {
  if (props.editorHasSql) {
    void showConfirm(() => {
      confirmingRemove.value = null;
      confirmingReplace.value = favorite;
    });
  } else {
    emit("insert", favorite.sql);
  }
}

function replace() {
  const favorite = confirmingReplace.value;
  confirmingReplace.value = null;
  if (favorite) emit("insert", favorite.sql);
}

function askRemove(favorite: Favorite) {
  void showConfirm(() => {
    confirmingReplace.value = null;
    confirmingRemove.value = favorite;
  });
}

async function remove() {
  const favorite = confirmingRemove.value;
  confirmingRemove.value = null;
  returnFocus = null;
  if (favorite) emit("remove", favorite.id);
  // 押したボタンが行ごと消えるので、検索欄にフォーカスを移す
  await nextTick();
  searchInput.value?.focus();
}

async function startRename(favorite: Favorite) {
  confirmingReplace.value = null;
  confirmingRemove.value = null;
  editing.value = { id: favorite.id, name: favorite.name, submitted: false };
  await nextTick();
  renameInput.value[0]?.focus();
  renameInput.value[0]?.select();
}

const renameError = computed(() => (editing.value?.submitted ? favoriteNameError(editing.value.name) : null));

/** 名前の変更を終える。保存したかやめたかにかかわらず、その行のお気に入りにフォーカスを戻す。 */
async function finishRename(save: boolean) {
  const e = editing.value;
  if (!e) return;
  if (save) {
    e.submitted = true;
    if (favoriteNameError(e.name)) {
      renameInput.value[0]?.focus();
      return;
    }
    emit("rename", e.id, e.name);
  }
  editing.value = null;
  await nextTick();
  list.value?.querySelector<HTMLElement>(`[data-id="${CSS.escape(e.id)}"] .item`)?.focus();
}
</script>

<template>
  <dialog
    ref="dialog"
    class="app-dialog list-dialog w-[min(820px,92vw)]"
    aria-labelledby="favorites-title"
    @cancel.prevent="emit('close')"
    @close="emit('closed')"
  >
    <h2 id="favorites-title" class="flex items-center gap-2 text-base font-semibold">
      <Star class="size-5" />
      {{ msg.favorites.title }}
    </h2>
    <p v-if="error" class="save-failed">
      <CircleAlert class="size-4 shrink-0" />
      {{ error }}
    </p>

    <div class="search">
      <Search class="search-icon" />
      <input
        ref="searchInput"
        v-model="query"
        type="text"
        :placeholder="msg.favorites.filter"
        :aria-label="msg.favorites.filter"
      />
    </div>

    <p v-if="favorites.length === 0" class="note">
      {{ msg.favorites.empty }}
    </p>
    <p v-else-if="shown.length === 0" class="note">{{ msg.favorites.noMatch }}</p>
    <ul v-else ref="list" class="list">
      <li v-for="f in shown" :key="f.id" :data-id="f.id">
        <form v-if="editing?.id === f.id" class="rename" @submit.prevent="finishRename(true)">
          <input
            ref="renameInput"
            v-model="editing.name"
            type="text"
            :maxlength="FAVORITE_NAME_LIMIT"
            :aria-label="msg.favorites.nameLabel"
            :aria-invalid="renameError !== null"
            @keydown.esc.stop.prevent="finishRename(false)"
          />
          <span v-if="renameError" class="text-sm text-destructive">{{ renameError }}</span>
          <span class="flex gap-2">
            <Button type="submit" size="sm">{{ msg.common.save }}</Button>
            <Button type="button" variant="outline" size="sm" @click="finishRename(false)">{{ msg.common.back }}</Button>
          </span>
        </form>
        <template v-else>
          <button
            type="button"
            class="item"
            :class="{ selected: confirmingReplace?.id === f.id || confirmingRemove?.id === f.id }"
            :title="msg.common.insertSql"
            @click="choose(f)"
          >
            <span class="name">{{ f.name }}</span>
            <code class="sql">{{ f.sql }}</code>
          </button>
          <span class="row-actions">
            <Button
              variant="ghost"
              size="icon-sm"
              :aria-label="msg.favorites.renameNamed(f.name)"
              :title="msg.favorites.rename"
              @click="startRename(f)"
            >
              <Pencil />
            </Button>
            <Button variant="ghost" size="icon-sm" :aria-label="msg.favorites.removeNamed(f.name)" :title="msg.favorites.remove" @click="askRemove(f)">
              <Trash2 />
            </Button>
          </span>
        </template>
      </li>
    </ul>

    <!-- 確認文はボタンの上の行に置く（狭い画面でも、文が細く折り返されたりボタンが分かれたりしないように） -->
    <div class="mt-4 flex flex-wrap items-center justify-end gap-2">
      <template v-if="confirmingReplace">
        <span class="basis-full text-sm font-semibold">{{ msg.common.replaceSql }}</span>
        <Button ref="cancelButton" variant="outline" @click="cancelConfirm">{{ msg.common.back }}</Button>
        <Button @click="replace">{{ msg.common.replace }}</Button>
      </template>
      <template v-else-if="confirmingRemove">
        <!-- 名前が長くても「元に戻せません」が見えるよう、名前の部分だけを省略する -->
        <span class="basis-full text-sm font-semibold text-destructive">
          {{ msg.favorites.confirmRemove.before }}<span class="inline-block max-w-[12em] truncate align-bottom" :title="confirmingRemove.name">{{
            confirmingRemove.name
          }}</span>{{ msg.favorites.confirmRemove.after }}
        </span>
        <Button ref="cancelButton" variant="outline" @click="cancelConfirm">{{ msg.common.back }}</Button>
        <Button variant="destructive" @click="remove"><Trash2 />{{ msg.favorites.remove }}</Button>
      </template>
      <Button v-else variant="outline" @click="emit('close')">{{ msg.common.close }}</Button>
    </div>
  </dialog>
</template>

<style scoped src="../styles/sql-list-dialog.css"></style>
<style scoped>
.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}
.rename {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
}
</style>
