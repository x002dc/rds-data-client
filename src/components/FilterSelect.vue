<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Check, ChevronDown } from "@lucide/vue";
import {
  ComboboxAnchor,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxRoot,
  ComboboxTrigger,
  ComboboxViewport,
} from "reka-ui";
import { msg } from "@/lib/i18n";
import { filterOptions, type SelectOption } from "@/lib/selectOptions";

/** 文字で絞り込める選択欄。`modelValue` が選択肢にないときは `placeholder` を出す。 */
const props = defineProps<{ modelValue: string; options: SelectOption[]; label: string; placeholder: string }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const open = ref(false);
const query = ref("");
// 開くたびに、すべての選択肢から始める（閉じるときに空にすると、消える直前の一覧に全件を描き直して遅くなる）
watch(open, (isOpen) => {
  if (isOpen) query.value = "";
});

/**
 * 日本語入力の変換中のキー（確定の Enter や取り消しの Esc）で、選んだり閉じたりしないようにする。
 * WebKit は変換を終えてから keydown を送るので、isComposing だけでは見分けられず、keyCode も見る。
 */
function ignoreWhileComposing(event: KeyboardEvent) {
  if (!event.isComposing && event.keyCode !== 229) return;
  event.stopPropagation();
  if (event.key === "Escape") event.preventDefault(); // 外側の <dialog> も閉じないように
}

/** 一覧を開いているときの Esc は、一覧だけを閉じる。既定の動きを止めないと、外側の <dialog> まで閉じて入力中の内容が消える。 */
function closeListOnEsc(event: KeyboardEvent) {
  if (!open.value) return;
  event.preventDefault();
  event.stopPropagation();
  open.value = false;
}

const selected = computed(() => props.options.find((o) => o.value === props.modelValue));
const filtered = computed(() => filterOptions(props.options, query.value));
</script>

<template>
  <div class="filter-select" @keydown.capture="ignoreWhileComposing" @keydown.esc="closeListOnEsc">
    <ComboboxRoot
      v-model:open="open"
      :model-value="selected?.value ?? ''"
      ignore-filter
      :reset-search-term-on-select="false"
      :reset-search-term-on-blur="false"
      @update:model-value="(value) => value && emit('update:modelValue', String(value))"
    >
      <ComboboxAnchor as-child>
        <ComboboxTrigger
          type="button"
          class="trigger"
          tabindex="0"
          :aria-label="selected ? `${label}: ${selected.label}` : label"
          :title="selected?.title ?? selected?.label"
          :disabled="options.length === 0"
        >
          <span class="text">{{ selected?.label ?? placeholder }}</span>
          <ChevronDown class="size-4 shrink-0" />
        </ComboboxTrigger>
      </ComboboxAnchor>
      <!-- モーダルの <dialog> の中で使うので、body には移さない（移すとダイアログの裏に隠れる） -->
      <ComboboxContent
        class="content"
        position="popper"
        position-strategy="fixed"
        align="start"
        :side-offset="4"
        :collision-padding="8"
      >
        <!-- 一致するものがないときに Enter を押しても、フォームを送信しない -->
        <ComboboxInput
          v-model="query"
          class="query"
          auto-focus
          :placeholder="msg.common.filter"
          :aria-label="msg.common.filter"
          @keydown.enter.prevent
        />
        <!-- スクロールする枠には Tab で止まれてしまい、そこでは上下キーで選べないので、止まらないようにする -->
        <ComboboxViewport class="options" tabindex="-1">
          <ComboboxItem v-for="o in filtered" :key="o.value" :value="o.value" class="option" :title="o.title ?? o.label">
            <span class="mark"><ComboboxItemIndicator><Check class="size-4" /></ComboboxItemIndicator></span>
            <span class="text">{{ o.label }}</span>
          </ComboboxItem>
          <p v-if="filtered.length === 0" class="empty" role="status">{{ msg.common.noMatch }}</p>
        </ComboboxViewport>
      </ComboboxContent>
    </ComboboxRoot>
  </div>
</template>

<style>
/* Reka UI の部品の内側の要素には scoped のスタイルが届かないので、.filter-select で範囲を絞る */
.filter-select {
  .trigger {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    width: 100%;
    height: 2rem;
    padding: 0 0.5rem 0 0.625rem;
    border: 1px solid var(--input);
    border-radius: var(--radius-md);
    background: var(--card);
    color: var(--foreground);
    font-size: 13px;
    font-weight: 400;
  }
  .trigger:focus-visible {
    border-color: var(--ring);
    outline: none;
    box-shadow: 0 0 0 3px color-mix(in oklch, var(--ring) 35%, transparent);
  }
  .trigger:disabled {
    opacity: 0.6;
  }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .content {
    display: flex;
    flex-direction: column;
    z-index: 10;
    width: max-content;
    min-width: var(--reka-combobox-trigger-width);
    max-width: min(640px, var(--reka-combobox-content-available-width));
    max-height: min(320px, var(--reka-combobox-content-available-height));
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
  }
  .query {
    flex: none;
    margin: 6px;
  }
  .options {
    min-height: 0;
    padding: 0 4px 4px;
  }
  .option {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 8px 5px 4px;
    border-radius: var(--radius-sm);
    font-size: 13px;
    font-weight: 400;
    cursor: pointer;
  }
  .option[data-highlighted] {
    background: var(--accent);
    outline: none;
  }
  .mark {
    flex: 0 0 16px;
  }
  .empty {
    margin: 0;
    padding: 6px 8px;
    font-size: 13px;
    font-weight: 400;
    color: var(--muted-foreground);
  }
}
</style>
