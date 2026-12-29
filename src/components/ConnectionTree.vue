<script setup lang="ts">
import { includeSystem } from "@/lib/settings";
import { computed, ref } from "vue";
import {
  ChevronDown,
  ChevronRight,
  Database,
  Ellipsis,
  Eye,
  Folder,
  FolderOpen,
  FolderTree,
  Loader,
  Lock,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Search,
  Server,
  TableProperties,
  Sheet,
  SquareFunction,
  Trash2,
  Workflow,
  X,
} from "@lucide/vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { isLoggedOut as isProfileLoggedOut, type LoginStatuses } from "@/lib/login";
import { routineFullName, routineLabel, type RoutineEntry, type TableEntry } from "@/lib/catalog";
import type { ActiveTarget, SavedConnection } from "@/lib/connections";
import type { CommandError } from "@/lib/api";
import { msg } from "@/lib/i18n";
import { useContextMenu } from "@/composables/useContextMenu";
import { useModalDialog } from "@/composables/useModalDialog";
import { buildRows, tableKey, toggle, type TreeState } from "@/lib/tree";
import { fetchDatabases, fetchTables } from "@/lib/treeData";

/**
 * 左側の接続先のツリー（接続先 → データベース → [スキーマ →] 種類のフォルダー → テーブル・ビュー・関数・プロシージャ）。
 * クリックやダブルクリックでは、今のタブの実行先を変えない（書いてある SQL を、気づかずに別の接続先で実行しないように）。
 * 接続先・データベースの右クリックのメニューから、それを実行先にした新しいタブを開く。
 * テーブル・ビューをダブルクリックすると、SELECT を入れた新しいタブを開く。関数・プロシージャは定義のタブを開く。
 * `connectionsLocked`（どれかのタブが実行中やトランザクション中）のときは、接続先を編集・削除できない。
 */
const props = defineProps<{
  connections: SavedConnection[];
  active: ActiveTarget | null;
  connectionsLocked: boolean;
  /** トランザクション中。1 文の実行中は短いので、理由の 1 行はトランザクション中だけ出す（一覧が上下に動かないように）。 */
  inTransaction: boolean;
  /** ブラウザからログインしている途中のプロファイル（空は既定のプロファイル）。null ならログイン中ではない。 */
  loggingInProfile: string | null;
  /** プロファイルごとのログイン状態（空は既定のプロファイル）。ログインアイコンの色に使う。 */
  loginStatuses: LoginStatuses;
  /** ツリーの状態。データベースの一覧を実行先の選択肢にも使うため、App が持つ。 */
  state: TreeState;
}>();

function loginTitle(c: SavedConnection): string {
  const status = props.loginStatuses[c.profile];
  const { loginStatus, loginTitle: title } = msg.value.tree;
  return (status ? `${loginStatus[status]}\n` : "") + title(c.profile);
}
function logoutTitle(c: SavedConnection): string {
  const { logoutHead, logoutLocked, logoutTitle: title } = msg.value.tree;
  return `${logoutHead}\n${props.connectionsLocked ? logoutLocked : title(c.profile)}`;
}
const emit = defineEmits<{
  /** 接続先・データベースの右クリックのメニューから、それを実行先にした新しいタブを開く。 */
  openQuery: [target: ActiveTarget];
  add: [];
  edit: [id: string];
  remove: [id: string];
  /** 接続先のプロファイルからログアウトする（確認は App が出す）。 */
  logout: [id: string];
  /** テーブルのダブルクリック（または Enter）で新しいタブを開く。`target` はそのテーブルがあるデータベース。 */
  openTable: [target: ActiveTarget, table: TableEntry];
  /** テーブルの右クリックのメニューから、テーブル定義のタブを開く。`target` はそのテーブルがあるデータベース。 */
  openDefinition: [target: ActiveTarget, table: TableEntry];
  /** 関数・プロシージャのダブルクリック（Enter）か右クリックのメニューから、定義のタブを開く。 */
  openRoutine: [target: ActiveTarget, routine: RoutineEntry];
  /** 接続先のプロファイルで、ブラウザから AWS にログインする。 */
  login: [id: string];
  /** 一覧の取得が失敗した（App がログイン状態に反映する）。 */
  loadFailed: [id: string, error: CommandError];
}>();

// 開閉と一覧の取得はツリーの操作なので、App が持つ状態をここで直接書き換える（props の中身の書き換え）。
// App 側が書き換えるのは、選択肢のための取得（ensureLoaded）と、接続先の変更での破棄（forget）だけ
const state = props.state;
/** 接続先・データベース・テーブルの名前で絞り込む文字（開いている部分だけを探す）。 */
const filter = ref("");
const rows = computed(() => buildRows(props.connections, state, includeSystem.value, filter.value));

/** 未ログインのプロファイルなら true。一覧の取得は AWS に問い合わせるので、開けなくする（閉じるのはできる）。 */
function isLoggedOut(c: SavedConnection): boolean {
  return isProfileLoggedOut(props.loginStatuses, c.profile);
}

function toggleConnection(c: SavedConnection) {
  if (!state.databases[c.id]?.expanded && isLoggedOut(c)) return;
  void toggle(state.databases, c.id, () => fetchDatabases(c), (error) => emit("loadFailed", c.id, error));
}

function toggleDatabase(c: SavedConnection, database: string) {
  if (!state.tables[tableKey(c.id, database)]?.expanded && isLoggedOut(c)) return;
  void toggle(
    state.tables,
    tableKey(c.id, database),
    () => fetchTables(c, database),
    (error) => emit("loadFailed", c.id, error),
  );
}

/** ダブルクリックで開閉する。開閉ボタンや「⋯」のダブルクリックは、それぞれのボタンの操作として扱う。 */
function onNodeDblclick(event: MouseEvent, toggleNode: () => void) {
  if ((event.target as Element).closest("button")) return;
  toggleNode();
}

/** テーブルの完全な名前（PostgreSQL はスキーマ付き）。 */
function tableName(t: TableEntry): string {
  return t.schema ? `${t.schema}.${t.name}` : t.name;
}

/**
 * 右クリック（または ⋯ ボタン）で開いたメニュー。`node` は閉じたあとにフォーカスを戻すノード。
 * 接続先なら新しいタブで開く・編集・削除、データベースなら新しいタブで開く、テーブルならテーブル定義、関数・プロシージャなら定義を出す。
 */
type MenuItem =
  | { kind: "connection"; id: string }
  | { kind: "database"; target: ActiveTarget }
  | { kind: "table"; target: ActiveTarget; table: TableEntry }
  | { kind: "routine"; target: ActiveTarget; routine: RoutineEntry };
const { menu, open: showMenu, close: closeMenu, leave: leaveMenu, onFocusOut: onMenuFocusOut } =
  useContextMenu<MenuItem>("menuElement");

const listElement = ref<HTMLElement | null>(null);

/** ↑ / ↓ で、表示している前後の行（接続先・データベース・スキーマ・テーブル）にフォーカスを移す。 */
function moveFocus(event: KeyboardEvent, step: 1 | -1) {
  const current = (event.target as HTMLElement).closest<HTMLElement>(".node");
  if (!current || !listElement.value) return;
  event.preventDefault();
  const nodes = [...listElement.value.querySelectorAll<HTMLElement>(".node")];
  nodes[nodes.indexOf(current) + step]?.focus();
}

/** 右クリックか ⋯ ボタン（`fromButton`）でメニューを開く。⋯ ボタンのときはボタンの下に出し、閉じたらノードにフォーカスを戻す。 */
function openMenu(item: MenuItem, event: MouseEvent, fromButton: boolean) {
  const target = event.currentTarget as HTMLElement;
  void showMenu(item, event, fromButton ? { node: target.closest<HTMLElement>(".node") ?? target, below: true } : {});
}

function chooseEdit(id: string) {
  leaveMenu();
  emit("edit", id);
}

function chooseRemove(id: string) {
  leaveMenu();
  askRemove(id);
}

function chooseDefinition(target: ActiveTarget, table: TableEntry) {
  closeMenu();
  emit("openDefinition", target, table);
}

function chooseRoutine(target: ActiveTarget, routine: RoutineEntry) {
  closeMenu();
  emit("openRoutine", target, routine);
}

function chooseOpenQuery(target: ActiveTarget) {
  closeMenu();
  emit("openQuery", target);
}

function isActive(id: string, database: string) {
  return props.active?.connectionId === id && props.active.database === database;
}

/** 削除の確認ダイアログで確かめている接続先。 */
const removing = ref<SavedConnection | null>(null);
useModalDialog("removeDialog", () => removing.value !== null);

function askRemove(id: string) {
  removing.value = props.connections.find((c) => c.id === id) ?? null;
}

function answerRemove(ok: boolean) {
  if (ok && removing.value) emit("remove", removing.value.id);
  removing.value = null;
}
</script>

<template>
  <nav class="tree" :aria-label="msg.tree.label">
    <div class="header">
      <span>{{ msg.tree.label }}</span>
      <Button variant="ghost" size="icon-sm" :title="msg.tree.add" :aria-label="msg.tree.add" @click="emit('add')">
        <Plus />
      </Button>
    </div>
    <p v-if="inTransaction" class="locked">
      <Lock class="size-3.5 shrink-0" />
      {{ msg.tree.transactionNotice }}
    </p>
    <div v-if="connections.length > 0" class="filter">
      <Search class="filter-icon" />
      <input
        v-model="filter"
        type="text"
        :placeholder="msg.tree.filterPlaceholder"
        :aria-label="msg.tree.filterLabel"
        :title="msg.tree.filterTitle"
        @keydown.esc="filter = ''"
      />
      <button
        v-if="filter"
        type="button"
        class="filter-clear"
        :title="msg.tree.clearFilterTitle"
        :aria-label="msg.tree.clearFilter"
        @click="filter = ''"
      >
        <X />
      </button>
    </div>
    <p v-if="connections.length === 0" class="empty">{{ msg.tree.empty }}</p>
    <ul ref="listElement" @keydown.down="moveFocus($event, 1)" @keydown.up="moveFocus($event, -1)">
      <li v-for="row in rows" :key="row.key">
        <div
          v-if="row.kind === 'connection'"
          class="node"
          :class="[`level-${row.level}`, { active: isActive(row.c.id, '') }]"
          role="button"
          tabindex="0"
          :aria-current="isActive(row.c.id, '') ? 'true' : undefined"
          :aria-expanded="row.expanded"
          :title="msg.tree.connectionTitle(row.c.name)"
          @dblclick="onNodeDblclick($event, () => toggleConnection(row.c))"
          @keydown.enter.self="toggleConnection(row.c)"
          @keydown.right.self.prevent="row.expanded || toggleConnection(row.c)"
          @keydown.left.self.prevent="row.expanded && toggleConnection(row.c)"
          @contextmenu.prevent="openMenu({ kind: 'connection', id: row.c.id }, $event, false)"
        >
          <button
            type="button"
            class="twisty"
            tabindex="-1"
            @mousedown.prevent
            :disabled="!row.expanded && isLoggedOut(row.c)"
            :title="!row.expanded && isLoggedOut(row.c) ? msg.tree.openNeedsLogin : undefined"
            :aria-label="row.expanded ? msg.tree.closeDatabases : msg.tree.openDatabases"
            @click.stop="toggleConnection(row.c)"
          >
            <ChevronDown v-if="row.expanded" />
            <ChevronRight v-else />
          </button>
          <Server class="type-icon" />
          <span class="label">{{ row.c.name }}</span>
          <Badge v-if="row.c.production" variant="destructive" class="h-4 px-1.5 text-[10px]">{{ msg.common.production }}</Badge>
          <!-- ログイン状態を色だけに頼らず伝える（アイコンの赤だけでは見分けにくい人がいるため） -->
          <Badge
            v-if="loginStatuses[row.c.profile] === 'logged_out'"
            variant="outline"
            class="login-out-badge h-4 px-1.5 text-[10px]"
          >
            {{ msg.tree.loginStatus.logged_out }}
          </Badge>
          <!-- ログイン中はログアウトのボタンにする。状態と読み違えないよう、目立たない灰色で出す -->
          <Button
            v-if="loginStatuses[row.c.profile] === 'logged_in'"
            type="button"
            variant="ghost"
            size="icon-xs"
            class="text-muted-foreground"
            :disabled="loggingInProfile !== null || connectionsLocked"
            :aria-label="msg.tree.logoutLabel(row.c.name)"
            :title="logoutTitle(row.c)"
            @click.stop="emit('logout', row.c.id)"
          >
            <LogOut />
          </Button>
          <Button
            v-else
            type="button"
            variant="ghost"
            size="icon-xs"
            class="text-muted-foreground"
            :class="{ 'login-out': loginStatuses[row.c.profile] === 'logged_out' }"
            :disabled="loggingInProfile !== null"
            :aria-label="msg.tree.loginLabel(row.c.name, msg.tree.loginStatus[loginStatuses[row.c.profile] ?? 'checking'])"
            :title="loginTitle(row.c)"
            @click.stop="emit('login', row.c.id)"
          >
            <Loader v-if="loggingInProfile === row.c.profile" class="animate-spin" />
            <LogIn v-else />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            class="text-muted-foreground"
            :aria-label="msg.tree.menuLabel(row.c.name)"
            :title="msg.tree.menuTitle"
            @click.stop="openMenu({ kind: 'connection', id: row.c.id }, $event, true)"
          >
            <Ellipsis />
          </Button>
        </div>

        <div
          v-else-if="row.kind === 'database'"
          class="node"
          :class="[`level-${row.level}`, { active: isActive(row.c.id, row.database) }]"
          role="button"
          tabindex="0"
          :aria-current="isActive(row.c.id, row.database) ? 'true' : undefined"
          :aria-expanded="row.expanded"
          :title="msg.tree.databaseTitle(row.database)"
          @dblclick="onNodeDblclick($event, () => toggleDatabase(row.c, row.database))"
          @keydown.enter.self="toggleDatabase(row.c, row.database)"
          @keydown.right.self.prevent="row.expanded || toggleDatabase(row.c, row.database)"
          @keydown.left.self.prevent="row.expanded && toggleDatabase(row.c, row.database)"
          @contextmenu.prevent="
            openMenu({ kind: 'database', target: { connectionId: row.c.id, database: row.database } }, $event, false)
          "
        >
          <button
            type="button"
            class="twisty"
            tabindex="-1"
            @mousedown.prevent
            :disabled="!row.expanded && isLoggedOut(row.c)"
            :title="!row.expanded && isLoggedOut(row.c) ? msg.tree.openNeedsLogin : undefined"
            :aria-label="row.expanded ? msg.tree.closeContents : msg.tree.openContents"
            @click.stop="toggleDatabase(row.c, row.database)"
          >
            <ChevronDown v-if="row.expanded" />
            <ChevronRight v-else />
          </button>
          <Database class="type-icon" />
          <span class="label">{{ row.database }}</span>
        </div>

        <div
          v-else-if="row.kind === 'schema'"
          class="node"
          :class="`level-${row.level}`"
          role="button"
          tabindex="0"
          :aria-expanded="row.expanded"
          @click="state.openSchemas[row.key] = !row.expanded"
          @keydown.enter.self="state.openSchemas[row.key] = !row.expanded"
          @keydown.right.self.prevent="state.openSchemas[row.key] = true"
          @keydown.left.self.prevent="state.openSchemas[row.key] = false"
        >
          <span class="twisty" aria-hidden="true">
            <ChevronDown v-if="row.expanded" />
            <ChevronRight v-else />
          </span>
          <FolderTree class="type-icon" />
          <span class="label">{{ row.schema }}</span>
        </div>

        <div
          v-else-if="row.kind === 'folder'"
          class="node"
          :class="`level-${row.level}`"
          role="button"
          tabindex="0"
          :aria-expanded="row.expanded"
          @click="state.openFolders[row.key] = !row.expanded"
          @keydown.enter.self="state.openFolders[row.key] = !row.expanded"
          @keydown.right.self.prevent="state.openFolders[row.key] = true"
          @keydown.left.self.prevent="state.openFolders[row.key] = false"
        >
          <span class="twisty" aria-hidden="true">
            <ChevronDown v-if="row.expanded" />
            <ChevronRight v-else />
          </span>
          <FolderOpen v-if="row.expanded" class="type-icon" />
          <Folder v-else class="type-icon" />
          <span class="label">{{ msg.tree.folders[row.folder] }}</span>
          <span class="kind">{{ row.count }}</span>
        </div>

        <div
          v-else-if="row.kind === 'routine'"
          class="node"
          :class="`level-${row.level}`"
          role="button"
          tabindex="0"
          :title="msg.tree.routineTitle(routineFullName(row.routine))"
          @dblclick="emit('openRoutine', { connectionId: row.c.id, database: row.database }, row.routine)"
          @keydown.enter.self="emit('openRoutine', { connectionId: row.c.id, database: row.database }, row.routine)"
          @contextmenu.prevent="
            openMenu({ kind: 'routine', target: { connectionId: row.c.id, database: row.database }, routine: row.routine }, $event, false)
          "
        >
          <span class="twisty" aria-hidden="true" />
          <SquareFunction v-if="row.routine.kind === 'function'" class="type-icon" />
          <Workflow v-else class="type-icon" />
          <span class="label">{{ routineLabel(row.routine) }}</span>
        </div>

        <div
          v-else-if="row.kind === 'table'"
          class="node"
          :class="`level-${row.level}`"
          role="button"
          tabindex="0"
          :title="msg.tree.tableTitle(tableName(row.table))"
          @dblclick="emit('openTable', { connectionId: row.c.id, database: row.database }, row.table)"
          @keydown.enter.self="emit('openTable', { connectionId: row.c.id, database: row.database }, row.table)"
          @contextmenu.prevent="
            openMenu({ kind: 'table', target: { connectionId: row.c.id, database: row.database }, table: row.table }, $event, false)
          "
        >
          <span class="twisty" aria-hidden="true" />
          <Eye v-if="row.table.view" class="type-icon" />
          <Sheet v-else class="type-icon" />
          <span class="label">{{ row.table.name }}</span>
        </div>

        <p v-else-if="row.kind === 'error'" class="status error" :class="`level-${row.level}`" role="alert">
          <span>{{ row.error.hint ?? msg.tree.loadFailed }}</span>
          <span class="message">{{ row.error.message }}</span>
          <span>{{ msg.tree.loadFailedHint }}</span>
        </p>

        <p v-else class="status" :class="`level-${row.level}`">{{ row.text }}</p>
      </li>
    </ul>

    <div
      v-if="menu"
      ref="menuElement"
      class="app-menu"
      role="menu"
      tabindex="-1"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @keydown.esc="leaveMenu"
      @focusout="onMenuFocusOut"
    >
      <template v-if="menu.item.kind === 'connection'">
        <button type="button" role="menuitem" @click="chooseOpenQuery({ connectionId: menu.item.id, database: '' })">
          <Plus />{{ msg.tree.openQuery }}
        </button>
        <hr />
        <!-- 使っている接続先が変わらないよう、実行中やトランザクション中は編集・削除できない -->
        <button
          type="button"
          role="menuitem"
          :disabled="connectionsLocked"
          :title="connectionsLocked ? msg.tree.menuLocked : undefined"
          @click="chooseEdit(menu.item.id)"
        >
          <Pencil />{{ msg.tree.edit }}
        </button>
        <button
          type="button"
          role="menuitem"
          class="danger-text"
          :disabled="connectionsLocked"
          :title="connectionsLocked ? msg.tree.menuLocked : undefined"
          @click="chooseRemove(menu.item.id)"
        >
          <Trash2 />{{ msg.tree.remove }}
        </button>
      </template>
      <button
        v-else-if="menu.item.kind === 'database'"
        type="button"
        role="menuitem"
        @click="chooseOpenQuery(menu.item.target)"
      >
        <Plus />{{ msg.tree.openQuery }}
      </button>
      <button
        v-else-if="menu.item.kind === 'table'"
        type="button"
        role="menuitem"
        @click="chooseDefinition(menu.item.target, menu.item.table)"
      >
        <TableProperties />{{ msg.tree.tableDefinition }}
      </button>
      <button v-else type="button" role="menuitem" @click="chooseRoutine(menu.item.target, menu.item.routine)">
        <TableProperties />{{ msg.tree.definition }}
      </button>
    </div>

    <dialog ref="removeDialog" class="app-dialog w-[min(480px,90vw)]" @cancel.prevent="answerRemove(false)">
      <template v-if="removing">
        <h2 class="text-base font-semibold">{{ msg.tree.removeTitle }}</h2>
        <p class="mt-2 text-sm">{{ msg.tree.removeDescription(removing.name) }}</p>
        <div class="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" autofocus @click="answerRemove(false)">{{ msg.common.cancel }}</Button>
          <Button type="button" variant="destructive" @click="answerRemove(true)">{{ msg.tree.removeSubmit }}</Button>
        </div>
      </template>
    </dialog>
  </nav>
</template>

<style scoped>
.tree {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border-right: 1px solid var(--border);
  background: var(--sidebar);
  font-size: 13px;
}
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 6px 6px 14px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--muted-foreground);
  border-bottom: 1px solid var(--border);
}
.empty {
  margin: 14px;
  color: var(--muted-foreground);
}
/* 見出し・注意・チェックボックスは残し、一覧だけをスクロールする */
ul {
  flex: 1;
  min-height: 0;
  overflow: auto;
  list-style: none;
  margin: 0;
  padding: 4px 6px;
}
.node {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding-right: 4px;
  border-radius: var(--radius-md);
  cursor: pointer;
  user-select: none;
}
.node:hover {
  background: var(--muted);
}
.node:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
}
.node.active {
  background: var(--selection);
  color: var(--primary);
  font-weight: 600;
}
.node.active .type-icon {
  color: var(--primary);
}
.locked {
  display: flex;
  gap: 6px;
  margin: 0;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--warning-muted);
  color: var(--warning);
  font-size: 12px;
}
/* 字下げ。状態の行は、開閉の印（16px）と間隔（6px）のぶん右にずらして名前の位置にそろえる */
.node.level-0 {
  padding-left: 2px;
}
.node.level-1 {
  padding-left: 16px;
}
.node.level-2 {
  padding-left: 30px;
}
.node.level-3 {
  padding-left: 44px;
}
.node.level-4 {
  padding-left: 58px;
}
/* 絞り込みで何も一致しないときの行 */
.status.level-0 {
  padding-left: 8px;
}
.status.level-1 {
  padding-left: 38px;
}
.status.level-2 {
  padding-left: 52px;
}
.twisty {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
}
.twisty :deep(svg) {
  width: 14px;
  height: 14px;
}
.type-icon {
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  color: var(--muted-foreground);
}
.filter {
  position: relative;
  display: flex;
  align-items: center;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
}
.filter input {
  flex: 1;
  height: 1.75rem;
  padding: 0 1.75rem 0 1.75rem;
  font-size: 12px;
}
.filter-icon {
  position: absolute;
  left: 15px;
  width: 14px;
  height: 14px;
  color: var(--muted-foreground);
  pointer-events: none;
}
.filter-clear {
  position: absolute;
  right: 12px;
  display: flex;
  padding: 2px;
  border-radius: var(--radius-sm);
  color: var(--muted-foreground);
}
.filter-clear:hover {
  background: var(--muted);
  color: var(--foreground);
}
.filter-clear svg {
  width: 14px;
  height: 14px;
}
.status {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding-top: 2px;
  padding-bottom: 2px;
  padding-right: 8px;
  color: var(--muted-foreground);
  font-size: 12px;
}
.status.error {
  color: var(--destructive-foreground);
  overflow-wrap: anywhere;
}
.status.error .message {
  color: var(--muted-foreground);
}
.kind {
  flex-shrink: 0;
  color: var(--muted-foreground);
  font-size: 11px;
}
.label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
button.twisty:disabled {
  opacity: 0.35;
  cursor: default;
}
.login-out-badge {
  border-color: color-mix(in oklch, var(--destructive) 50%, transparent);
  color: var(--destructive);
}
/* 未ログインはログインアイコンを赤にする（「未ログイン」の文字も出す）。ログイン中はログアウトのアイコンになる */
.login-out {
  color: var(--destructive);
}
</style>
