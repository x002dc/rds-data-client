<script setup lang="ts">
import { computed, ref } from "vue";
import { TriangleAlert } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { msg } from "@/lib/i18n";
import { tabsToClose, type CloseTabsAction, type TabActivity } from "@/lib/tabs";
import { useContextMenu } from "@/composables/useContextMenu";
import { useModalDialog } from "@/composables/useModalDialog";

/**
 * クエリのタブの右クリックメニュー（このタブ・他のタブ・右側のタブ・すべてを閉じる）。開くのは `open`（App が呼ぶ）。
 * まとめて閉じるタブに SQL が書いてあれば、閉じる前に確かめる（閉じたタブの SQL は元に戻せないため）。
 * 実行中・トランザクション中のタブは閉じない。
 */
const props = defineProps<{
  /** タブの並び。`hasSql` は SQL が書いてある（閉じると消える）タブ。 */
  tabs: { id: string; hasSql: boolean }[];
  activity: TabActivity;
}>();
const emit = defineEmits<{
  /** `ids` のタブを閉じる。`keepId` は右クリックしたタブ（今のタブを閉じたら、残っていればこれを選ぶ）。 */
  close: [ids: string[], keepId: string];
}>();

const ACTIONS: CloseTabsAction[] = ["this", "others", "right", "all"];

/** 開いているメニュー。`item` は右クリックしたタブの id。閉じたら、そのタブにフォーカスを戻す。 */
const { menu, open: openMenu, close: dismiss, leave, onFocusOut } = useContextMenu<string>("menuElement");

/** `tabId` のタブを右クリック（またはメニューキー）したときに、メニューを開く。 */
function open(tabId: string, event: MouseEvent) {
  void openMenu(tabId, event);
}
defineExpose({ open });

/** 右クリックしたタブの位置。 */
const index = computed(() => props.tabs.findIndex((t) => t.id === menu.value?.item));

/** 操作ごとに閉じるタブ（閉じるタブがない操作は押せない）。 */
const targets = computed(() =>
  Object.fromEntries(
    ACTIONS.map((action) => [action, index.value < 0 ? [] : tabsToClose(props.tabs, index.value, action, props.activity)]),
  ) as Record<CloseTabsAction, string[]>,
);

/** 確かめている「閉じる」。 */
const pending = ref<{ ids: string[]; keepId: string; node: HTMLElement; withSql: number; skipped: number } | null>(
  null,
);
useModalDialog("dialog", () => pending.value !== null);
const IDLE: TabActivity = { runningTabId: null, transactionTabId: null };

function choose(action: CloseTabsAction) {
  const current = menu.value;
  if (!current) return;
  const ids = targets.value[action];
  // メニューを閉じると menu が null になるので、右クリックしたタブの位置は先に取っておく
  const at = index.value;
  dismiss();
  const closing = new Set(ids);
  const withSql = props.tabs.filter((t) => closing.has(t.id) && t.hasSql).length;
  // 1 つだけ閉じるときは、× ボタンと同じく確かめない
  if (action === "this" || withSql === 0) {
    emit("close", ids, current.item);
    return;
  }
  // 実行中・トランザクション中のために閉じないタブの数
  const skipped = tabsToClose(props.tabs, at, action, IDLE).length - ids.length;
  pending.value = { ids, keepId: current.item, node: current.node, withSql, skipped };
}

function answer(ok: boolean) {
  const p = pending.value;
  pending.value = null;
  if (!p) return;
  if (ok) emit("close", p.ids, p.keepId);
  // やめたときは、押したメニューの項目が消えているので、右クリックしたタブにフォーカスを戻す
  else p.node.focus();
}
</script>

<template>
  <div
    v-if="menu"
    ref="menuElement"
    class="app-menu"
    role="menu"
    tabindex="-1"
    :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
    @keydown.esc="leave"
    @focusout="onFocusOut"
  >
    <template v-for="(action, i) in ACTIONS" :key="action">
      <!-- 1 つだけ閉じる操作と、まとめて閉じる操作を分ける -->
      <hr v-if="i === 1" />
      <button
        type="button"
        role="menuitem"
        :disabled="targets[action].length === 0"
        @click.stop="choose(action)"
      >
        {{ msg.tabMenu[action] }}
      </button>
    </template>
  </div>

  <!-- Esc で閉じたときは cancel イベントになるので、閉じない扱いにする -->
  <dialog ref="dialog" class="app-dialog w-[min(480px,90vw)]" @cancel.prevent="answer(false)">
    <template v-if="pending">
      <h2 class="flex items-center gap-2 text-base font-semibold">
        <TriangleAlert class="size-5 text-destructive" />
        {{ msg.tabMenu.confirm(pending.ids.length) }}
      </h2>
      <p class="mt-2 text-sm">
        {{ msg.tabMenu.withSql(pending.withSql) }}
      </p>
      <p v-if="pending.skipped > 0" class="mt-1 text-sm text-muted-foreground">
        {{ msg.tabMenu.skipped(pending.skipped) }}
      </p>
      <div class="mt-4 flex justify-end gap-2">
        <Button variant="outline" autofocus @click="answer(false)">{{ msg.common.cancel }}</Button>
        <Button variant="destructive" @click="answer(true)">{{ msg.common.close }}</Button>
      </div>
    </template>
  </dialog>
</template>
