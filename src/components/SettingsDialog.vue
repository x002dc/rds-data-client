<script setup lang="ts">
import { nextTick, ref } from "vue";
import { Settings } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { LANGUAGES, language, msg } from "@/lib/i18n";
import { copyWithHeader, csvFormulaGuard, includeSystem } from "@/lib/settings";

/** 画面右上の ⚙ で開く、アプリ全体の設定のダイアログ。設定は効く場所ごとのタブに分ける。 */
const TABS = ["general", "result", "tree"] as const;
type TabId = (typeof TABS)[number];

const dialog = ref<HTMLDialogElement | null>(null);
const button = ref<InstanceType<typeof Button> | null>(null);
const tabList = ref<HTMLElement | null>(null);
const current = ref<TabId>("general");

function open() {
  dialog.value?.showModal();
}

function close() {
  dialog.value?.close();
}

/** 閉じたら ⚙ にフォーカスを戻す。 */
function onClosed() {
  (button.value?.$el as HTMLElement | undefined)?.focus();
}

/** タブの上で ← / → / Home / End を押したら、タブを切り替えてフォーカスを移す。 */
async function onTabKeydown(event: KeyboardEvent) {
  const index = TABS.indexOf(current.value);
  const next = {
    ArrowLeft: (index - 1 + TABS.length) % TABS.length,
    ArrowRight: (index + 1) % TABS.length,
    Home: 0,
    End: TABS.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  current.value = TABS[next];
  await nextTick();
  tabList.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
}
</script>

<template>
  <Button ref="button" variant="ghost" size="icon-sm" :title="msg.settings.title" :aria-label="msg.settings.title" aria-haspopup="dialog" @click="open">
    <Settings />
  </Button>
  <dialog ref="dialog" class="app-dialog w-[min(520px,92vw)]" aria-labelledby="settings-title" @close="onClosed">
    <h2 id="settings-title" class="flex items-center gap-2 text-base font-semibold">
      <Settings class="size-5" />
      {{ msg.settings.title }}
    </h2>

    <div ref="tabList" class="tabs" role="tablist" :aria-label="msg.settings.tabs" @keydown="onTabKeydown">
      <button
        v-for="tab in TABS"
        :id="`settings-tab-${tab}`"
        :key="tab"
        type="button"
        role="tab"
        class="tab"
        :aria-selected="current === tab"
        :aria-controls="`settings-panel-${tab}`"
        :tabindex="current === tab ? 0 : -1"
        @click="current = tab"
      >
        {{ msg.settings[tab] }}
      </button>
    </div>

    <div
      v-show="current === 'general'"
      id="settings-panel-general"
      class="panel"
      role="tabpanel"
      aria-labelledby="settings-tab-general"
    >
      <fieldset class="languages">
        <legend>{{ msg.settings.language }}</legend>
        <label v-for="l in LANGUAGES" :key="l.id" :lang="l.id">
          <input v-model="language" type="radio" name="language" :value="l.id" />
          {{ l.label }}
        </label>
      </fieldset>
    </div>
    <div
      v-show="current === 'result'"
      id="settings-panel-result"
      class="panel"
      role="tabpanel"
      aria-labelledby="settings-tab-result"
    >
      <label class="item">
        <input v-model="copyWithHeader" type="checkbox" aria-describedby="settings-copy-header" />
        <span>
          {{ msg.settings.copyWithHeader }}
          <span id="settings-copy-header" class="description">
            {{ msg.settings.copyWithHeaderDescription }}
          </span>
        </span>
      </label>
      <label class="item">
        <input v-model="csvFormulaGuard" type="checkbox" aria-describedby="settings-csv-formula" />
        <span>
          {{ msg.settings.csvFormulaGuard }}
          <span id="settings-csv-formula" class="description">
            {{ msg.settings.csvFormulaGuardDescription }}
          </span>
        </span>
      </label>
    </div>
    <div
      v-show="current === 'tree'"
      id="settings-panel-tree"
      class="panel"
      role="tabpanel"
      aria-labelledby="settings-tab-tree"
    >
      <label class="item">
        <input v-model="includeSystem" type="checkbox" aria-describedby="settings-include-system" />
        <span>
          {{ msg.settings.includeSystem }}
          <span id="settings-include-system" class="description">
            {{ msg.settings.includeSystemDescription }}
          </span>
        </span>
      </label>
    </div>

    <div class="mt-4 flex justify-end">
      <Button variant="outline" @click="close">{{ msg.common.close }}</Button>
    </div>
  </dialog>
</template>

<style scoped>
.tabs {
  display: flex;
  gap: 4px;
  margin-top: 12px;
  border-bottom: 1px solid var(--border);
}
.tab {
  margin-bottom: -1px;
  padding: 6px 12px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.tab:hover {
  color: var(--foreground);
}
.tab[aria-selected="true"] {
  border-bottom-color: var(--primary);
  color: var(--foreground);
  font-weight: 600;
}
.tab:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
  border-radius: var(--radius-sm);
}
.panel {
  min-height: 120px;
  padding-top: 8px;
  font-size: 13px;
}
.languages {
  display: flex;
  gap: 16px;
  padding: 8px;
}
.languages legend {
  float: left;
  margin-right: 8px;
}
.languages label {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.item input {
  margin-top: 3px;
  flex-shrink: 0;
}
.item:hover {
  background: var(--accent);
}
.description {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--muted-foreground);
}
</style>
