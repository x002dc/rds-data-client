<script setup lang="ts">
import { onMounted, ref } from "vue";

/**
 * 結果の表のセルの入力欄。入力中の値はこのコンポーネントだけが持つ
 * （親が持つと、1 文字打つたびに表全体（最大 1000 行）を描き直すため）。
 * Enter かフォーカスが外れたら確定、Esc でやめる。
 * `isNull` のときは、入力するまで空の入力欄に NULL と薄く出す（空文字と見分けられるように）。
 * 入力したあとは、空にして確定すると空文字になるので、NULL とは出さない。
 */
const props = defineProps<{ initial: string; label: string; isNull: boolean }>();
/** commit の `touched` は、一度でも入力したか（NULL のセルで、消して空にしたのか触っていないのかを見分ける）。 */
const emit = defineEmits<{ commit: [value: string, touched: boolean]; cancel: [] }>();

const draft = ref(props.initial);
const input = ref<HTMLInputElement | null>(null);
/** 確定かキャンセルを一度だけ伝える（Enter のあと、入力欄が消えるときの blur で二重に伝えないように）。 */
let done = false;
const touched = ref(false);

onMounted(() => {
  input.value?.focus();
  input.value?.select();
});

function commit() {
  if (done) return;
  done = true;
  emit("commit", draft.value, touched.value);
}

function onInput() {
  touched.value = true;
}

function cancel() {
  if (done) return;
  done = true;
  emit("cancel");
}
</script>

<template>
  <input
    ref="input"
    v-model="draft"
    class="cell-input"
    :aria-label="label"
    :placeholder="isNull && !touched ? 'NULL' : undefined"
    @keydown.enter.prevent="commit"
    @keydown.esc.prevent.stop="cancel"
    @blur="commit"
    @input="onInput"
  />
</template>

<style scoped>
.cell-input {
  width: 100%;
  min-width: 8em;
  padding: 3px 9px;
  border: none;
  outline: 2px solid var(--primary);
  outline-offset: -2px;
  background: var(--card);
  color: var(--foreground);
  font: inherit;
}
</style>
