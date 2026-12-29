<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ConnectionForm from "./ConnectionForm.vue";
import { Button } from "@/components/ui/button";
import { msg } from "@/lib/i18n";
import { clusterName, connectionProblem, type SavedConnection } from "@/lib/connections";
import { useModalDialog } from "@/composables/useModalDialog";

/** 接続先を追加・編集するダイアログ。`connection` が null なら閉じている。 */
const props = defineProps<{ connection: SavedConnection | null; isNew: boolean }>();
const emit = defineEmits<{ save: [connection: SavedConnection]; cancel: [] }>();

/** 編集中の内容。保存するまで元の接続先は変えない。 */
const draft = ref<SavedConnection | null>(null);
watch(
  () => props.connection,
  (connection) => {
    draft.value = connection ? { ...connection } : null;
  },
);
useModalDialog("dialog", () => !!props.connection);

/** 名前が空なら、クラスター識別子を名前にする。 */
const toSave = computed(() => {
  const d = draft.value;
  return d ? { ...d, name: d.name.trim() || clusterName(d.resourceArn) } : null;
});
const problem = computed(() => (toSave.value ? connectionProblem(toSave.value) : ""));

function save() {
  if (toSave.value && !problem.value) emit("save", toSave.value);
}
</script>

<template>
  <!-- Esc で閉じたときは cancel イベントになるので、保存しない扱いにする -->
  <dialog ref="dialog" class="app-dialog w-[min(900px,90vw)]" @cancel.prevent="emit('cancel')">
    <form v-if="draft" class="flex flex-col gap-4" @submit.prevent="save">
      <h2 class="text-base font-semibold">{{ isNew ? msg.connectionDialog.add : msg.connectionDialog.edit }}</h2>
      <label class="flex max-w-80 flex-col gap-1 text-xs font-medium text-muted-foreground">
        {{ msg.common.name }}
        <input v-model="draft.name" :placeholder="clusterName(draft.resourceArn) || msg.connectionDialog.namePlaceholder" />
      </label>
      <ConnectionForm v-model="draft" />
      <div class="flex items-center justify-end gap-2 border-t pt-4">
        <span v-if="problem" class="mr-auto text-xs text-muted-foreground">{{ problem }}</span>
        <Button type="button" variant="outline" @click="emit('cancel')">{{ msg.common.cancel }}</Button>
        <Button type="submit" :disabled="problem !== ''">{{ msg.common.save }}</Button>
      </div>
    </form>
  </dialog>
</template>
