<script setup lang="ts">
import { Loader, LogIn } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { msg } from "@/lib/i18n";
import { useModalDialog } from "@/composables/useModalDialog";

/**
 * ブラウザからの AWS へのログインのダイアログ。
 * 押してすぐブラウザが開かないよう、まず確認する。ログインの途中は、ブラウザを閉じてしまったときのために中止できる。
 */
const props = defineProps<{
  /** ログインするプロファイル（空は既定のプロファイル）。null なら閉じている。 */
  profile: string | null;
  /** ブラウザでのログインを待っている途中。 */
  waiting: boolean;
}>();
const emit = defineEmits<{
  /** 「ログイン」を押した。 */
  start: [];
  /** ログインを始める前に閉じた。 */
  close: [];
  /** ログインの途中で中止した。 */
  abort: [];
  /** ダイアログが閉じ終わった（フォーカスを移すのはこのあと）。 */
  closed: [];
}>();

useModalDialog("dialog", () => props.profile !== null);

/** Esc や「キャンセル」「中止」。ログインの途中なら中止する。 */
function dismiss() {
  if (props.waiting) emit("abort");
  else emit("close");
}
</script>

<template>
  <dialog ref="dialog" class="app-dialog w-[min(480px,90vw)]" @cancel.prevent="dismiss" @close="emit('closed')">
    <h2 class="flex items-center gap-2 text-base font-semibold">
      <LogIn class="size-5" />
      {{ msg.login.title }}
    </h2>
    <template v-if="!waiting">
      <p class="mt-2 text-sm">
        {{ msg.login.description(profile ?? "") }}
      </p>
      <div class="mt-4 flex justify-end gap-2">
        <Button variant="outline" @click="dismiss">{{ msg.common.cancel }}</Button>
        <Button autofocus @click="emit('start')"><LogIn />{{ msg.common.login }}</Button>
      </div>
    </template>
    <template v-else>
      <p class="mt-2 flex items-center gap-2 text-sm">
        <Loader class="size-4 shrink-0 animate-spin" />
        {{ msg.login.waiting }}
      </p>
      <p class="mt-1 text-xs text-muted-foreground">
        {{ msg.login.waitingHint }}
      </p>
      <div class="mt-4 flex justify-end gap-2">
        <Button variant="outline" @click="dismiss">{{ msg.login.abort }}</Button>
      </div>
    </template>
  </dialog>
</template>
