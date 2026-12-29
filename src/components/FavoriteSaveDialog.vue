<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { CircleAlert, Star } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { msg } from "@/lib/i18n";
import { defaultFavoriteName, FAVORITE_NAME_LIMIT, favoriteNameError, favoriteSqlError } from "@/lib/favorites";
import { useModalDialog } from "@/composables/useModalDialog";

/**
 * SQL に名前を付けて、お気に入りに登録するダイアログ。
 */
const props = defineProps<{
  /** 登録する SQL。null なら閉じている。 */
  sql: string | null;
  /** 登録できなかった理由（端末の保存領域が足りないなど）。 */
  error: string | null;
}>();
const emit = defineEmits<{
  save: [name: string];
  close: [];
  /** ダイアログが閉じ終わった（フォーカスを移すのはこのあと）。 */
  closed: [];
}>();

const nameInput = ref<HTMLInputElement | null>(null);
const name = ref("");
/** 「登録」を押した（それまでは名前の誤りを出さない）。 */
const submitted = ref(false);

useModalDialog(
  "dialog",
  () => props.sql !== null,
  () => {
    name.value = defaultFavoriteName(props.sql ?? "");
    submitted.value = false;
    // 名前を入れ直しやすいよう、全体を選んでおく（値を入れた直後なので、描いてから選ぶ）
    void nextTick(() => {
      nameInput.value?.focus();
      nameInput.value?.select();
    });
  },
);

/** SQL が登録できない理由（空・長すぎる）。あれば登録のボタンを押せない。 */
const sqlError = computed(() => (props.sql === null ? null : favoriteSqlError(props.sql)));
const nameError = computed(() => (submitted.value ? favoriteNameError(name.value) : null));

function save() {
  submitted.value = true;
  if (sqlError.value || favoriteNameError(name.value)) {
    nameInput.value?.focus();
    return;
  }
  emit("save", name.value);
}
</script>

<template>
  <dialog
    ref="dialog"
    class="app-dialog w-[min(560px,90vw)]"
    aria-labelledby="favorite-save-title"
    @cancel.prevent="emit('close')"
    @close="emit('closed')"
  >
    <form @submit.prevent="save">
      <h2 id="favorite-save-title" class="flex items-center gap-2 text-base font-semibold">
        <Star class="size-5" />
        {{ msg.favorites.saveTitle }}
      </h2>
      <label class="mt-3 block text-sm" for="favorite-name">{{ msg.common.name }}</label>
      <input
        id="favorite-name"
        ref="nameInput"
        v-model="name"
        type="text"
        class="mt-1 w-full"
        :maxlength="FAVORITE_NAME_LIMIT"
        :aria-invalid="nameError !== null"
        :aria-describedby="nameError ? 'favorite-name-error' : undefined"
      />
      <p v-if="nameError" id="favorite-name-error" class="mt-1 text-sm text-destructive">{{ nameError }}</p>
      <p class="mt-3 text-sm">SQL</p>
      <code class="sql">{{ sql }}</code>
      <p v-if="sqlError ?? error" class="mt-2 flex items-center gap-1.5 text-sm text-destructive">
        <CircleAlert class="size-4 shrink-0" />{{ sqlError ?? error }}
      </p>
      <div class="mt-4 flex justify-end gap-2">
        <Button type="button" variant="outline" @click="emit('close')">{{ msg.common.cancel }}</Button>
        <Button type="submit" :disabled="sqlError !== null"><Star />{{ msg.favorites.submit }}</Button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
/* 長い SQL は 6 行まで見せる */
.sql {
  display: -webkit-box;
  margin-top: 4px;
  padding: 6px 8px;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 6;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--muted);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
}
</style>
