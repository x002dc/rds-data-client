<script setup lang="ts">
import { TriangleAlert } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { msg } from "@/lib/i18n";
import { useModalDialog } from "@/composables/useModalDialog";

/** 危険な SQL を実行する前の確認ダイアログ。 */
const props = defineProps<{ reason: string | null; sql: string }>();
const emit = defineEmits<{
  answer: [ok: boolean];
  /** ダイアログが閉じ終わった（フォーカスを移すのはこのあと）。 */
  closed: [];
}>();

useModalDialog("dialog", () => !!props.reason);
</script>

<template>
  <!-- Esc で閉じたときは cancel イベントになるので、実行しない扱いにする -->
  <dialog
    ref="dialog"
    class="app-dialog w-[min(640px,90vw)]"
    @cancel.prevent="emit('answer', false)"
    @close="emit('closed')"
  >
    <h2 class="flex items-center gap-2 text-base font-semibold">
      <TriangleAlert class="size-5 text-destructive" />
      {{ msg.confirm.title }}
    </h2>
    <p class="mt-2 text-sm">{{ reason }}</p>
    <pre
      class="mt-3 max-h-52 overflow-auto rounded-md border bg-muted px-3 py-2 font-mono text-[13px] whitespace-pre-wrap"
    >{{ sql }}</pre>
    <div class="mt-4 flex justify-end gap-2">
      <Button variant="outline" autofocus @click="emit('answer', false)">{{ msg.common.cancel }}</Button>
      <Button variant="destructive" @click="emit('answer', true)">{{ msg.confirm.submit }}</Button>
    </div>
  </dialog>
</template>
