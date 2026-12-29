<script setup lang="ts">
import { Loader, LogOut } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { msg } from "@/lib/i18n";
import type { LoginCommand } from "@/lib/api";
import { useModalDialog } from "@/composables/useModalDialog";

/**
 * AWS からのログアウトの確認ダイアログ。
 * ログアウトは手元に保存された認証情報を消すので、ターミナルの AWS CLI など、同じプロファイルを使うほかのツールにも効く。
 * SSO は AWS CLI の仕様で、すべての SSO のプロファイルが対象になるため、そのことも伝える。
 */
const props = defineProps<{
  /** ログアウトするプロファイル（空は既定のプロファイル）と、そのログインの方法。null なら閉じている。 */
  request: { profile: string; method: LoginCommand["method"] } | null;
  /** ログアウトしている途中。 */
  busy: boolean;
}>();
const emit = defineEmits<{
  answer: [ok: boolean];
  /** ダイアログが閉じ終わった（フォーカスを移すのはこのあと）。 */
  closed: [];
}>();

useModalDialog("dialog", () => !!props.request);

/** Esc や「キャンセル」。ログアウトの途中は閉じない（すぐ終わる）。 */
function cancel() {
  if (!props.busy) emit("answer", false);
}
</script>

<template>
  <dialog ref="dialog" class="app-dialog w-[min(480px,90vw)]" @cancel.prevent="cancel" @close="emit('closed')">
    <h2 class="flex items-center gap-2 text-base font-semibold">
      <LogOut class="size-5" />
      {{ msg.logout.title }}
    </h2>
    <p class="mt-2 text-sm">
      {{ msg.logout.description(request?.profile ?? "") }}
    </p>
    <p v-if="request?.method === 'sso'" class="mt-2 text-sm font-semibold text-destructive">
      {{ msg.logout.sso }}
    </p>
    <div class="mt-4 flex justify-end gap-2">
      <Button variant="outline" autofocus :disabled="busy" @click="cancel">{{ msg.common.cancel }}</Button>
      <Button variant="destructive" :disabled="busy" @click="emit('answer', true)">
        <Loader v-if="busy" class="animate-spin" />
        <LogOut v-else />
        {{ msg.logout.submit }}
      </Button>
    </div>
  </dialog>
</template>
