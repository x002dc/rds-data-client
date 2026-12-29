<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { Check, ChevronLeft, ChevronRight, CircleAlert, Copy, Download, Plus, Save, Trash2, Undo2 } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { msg } from "@/lib/i18n";
import CellEditor from "./CellEditor.vue";
import type { CellValue, QueryResult } from "@/lib/api";
import { toTsv, type ExportFormat, type SaveNotice } from "@/lib/exportResult";
import { copyWithHeader } from "@/lib/settings";
import { trackPointerDrag } from "@/lib/pointerDrag";
import { useContextMenu } from "@/composables/useContextMenu";
import {
  changeCount,
  displayValue,
  emptyChanges,
  setCellChange,
  type EditState,
  type EditValue,
  type GridChanges,
} from "@/lib/gridEdit";

const props = defineProps<{
  result: QueryResult;
  /** ファイルに保存している途中。保存のボタンを押せなくする。 */
  exporting: boolean;
  /** この結果を保存した結果。保存のボタンの行に出す（実行のエラーやステータスとは分ける）。 */
  saveNotice: SaveNotice | null;
  /** 結果を編集できるかどうか。null なら編集の操作を出さない（更新系の文の結果など）。 */
  edit: EditState | null;
  /** 実行中・保存中。編集の操作をできなくする。 */
  editLocked: boolean;
}>();
const emit = defineEmits<{
  /** 取得した全行（ページに関係なく）をファイルに保存する。 */
  export: [format: ExportFormat];
  /** 保存していない編集を DB に保存する。 */
  save: [];
}>();
/**
 * 保存していない編集。タブを切り替えても残るよう、タブ（親）が持つ。
 * 中身（updates / deleted / inserts）はここでその場で書き換え、丸ごと置き換えるのは破棄するときだけ。
 */
const changes = defineModel<GridChanges>("changes", { required: true });

/**
 * 1 ページに表示する行数。
 * 結果は Data API からまとめて届く（最大 1 MiB）が、数万行を一度に描画すると画面が固まるため、
 * 取得済みの行を画面側で区切って表示する。ページを切り替えても SQL は再実行しない。
 */
const PAGE_SIZE = 1000;

/** 列幅をドラッグで変えるときの最小幅（px）。 */
const MIN_COLUMN_WIDTH = 40;

const page = ref(0);
const scroller = ref<HTMLElement | null>(null);
const table = ref<HTMLTableElement | null>(null);
/**
 * 各列の幅（px、先頭は行番号の列）。null の間は内容に合わせた自動の幅。
 * 初めて列幅を変えたときに今の幅を写し取り、それ以降は固定の幅で表示する。
 */
const widths = ref<number[] | null>(null);
const tableWidth = computed(() => widths.value?.reduce((sum, w) => sum + w, 0) ?? 0);

const total = computed(() => props.result.rows.length);
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)));
const offset = computed(() => page.value * PAGE_SIZE);
const visibleRows = computed(() => props.result.rows.slice(offset.value, offset.value + PAGE_SIZE));

// 新しい結果が出たら 1 ページ目に戻す
watch(
  () => props.result,
  () => {
    page.value = 0;
    widths.value = null;
  },
);

function goTo(next: number) {
  page.value = Math.min(Math.max(next, 0), pageCount.value - 1);
  // 前のページのスクロール位置のままだと、途中の行から表示されてしまう
  scroller.value?.scrollTo({ top: 0 });
}

/** 見出しの右端をドラッグして、index 番目（先頭は行番号の列）の列幅を変える。 */
function startColumnResize(index: number, event: PointerEvent) {
  if (widths.value === null) {
    const cells = table.value?.tHead?.rows[0]?.cells;
    if (!cells) return;
    widths.value = Array.from(cells, (cell) => cell.getBoundingClientRect().width);
  }
  const startWidth = widths.value[index];
  const otherColumns = tableWidth.value - startWidth;
  let width = startWidth;
  // ドラッグ中は <col> と表の幅を直接変え、離したときにだけ widths に入れる。
  // widths を毎回変えると、表示中の全行（最大 1000 行）を動くたびに描き直してしまうため
  trackPointerDrag(
    event,
    (dx) => {
      width = Math.max(MIN_COLUMN_WIDTH, startWidth + dx);
      const col = table.value?.querySelectorAll("col")[index];
      if (!col || !table.value) return; // 初めてのドラッグで、<colgroup> がまだ描かれていない
      col.style.width = `${width}px`;
      table.value.style.width = `${otherColumns + width}px`;
    },
    () => {
      if (widths.value) widths.value[index] = width;
    },
  );
}

/** 編集の対象のテーブルとの対応。編集できなければ null。 */
const target = computed(() => (props.edit?.status === "ok" ? props.edit.target : null));
const pendingCount = computed(() => changeCount(changes.value));

/** セルの位置。`added` なら追加した行（`row` は追加した行の添字）、そうでなければ結果の行の添字。 */
interface CellRef {
  added: boolean;
  row: number;
  col: number;
}
const sameCell = (a: CellRef | null, b: CellRef) => !!a && a.added === b.added && a.row === b.row && a.col === b.col;

/** 選んでいるセル。NULL にする・行を削除する操作の対象。 */
const selected = ref<CellRef | null>(null);
/** 編集中のセルと、編集を始めたときの入力欄の値。 */
const editingCell = ref<CellRef | null>(null);
let draftStart = "";

// 新しい結果が出たら、選択と編集をやめる
watch(
  () => props.result,
  () => {
    selected.value = null;
    editingCell.value = null;
    selectedRows.value = new Set();
    rowAnchor = null;
    copyNotice.value = null;
    closeRowMenu();
  },
);

/** コピーするために選んだ行（結果の rows の添字。ページをまたいで選べる）。 */
const selectedRows = ref<Set<number>>(new Set());
/** Shift+クリックで範囲を選ぶときの起点の行。 */
let rowAnchor: number | null = null;
/** コピーした結果（行数か、失敗のメッセージ）。 */
const copyNotice = ref<{ ok: boolean; text: string } | null>(null);

/** 行番号のクリックで行を選ぶ。Shift で起点からの範囲、Ctrl（Mac は Cmd）で 1 行ずつ足し引きする。 */
function onRowNumberClick(row: number, event: MouseEvent) {
  copyNotice.value = null;
  if (event.shiftKey && rowAnchor !== null) {
    const [from, to] = rowAnchor < row ? [rowAnchor, row] : [row, rowAnchor];
    const next = event.ctrlKey || event.metaKey ? new Set(selectedRows.value) : new Set<number>();
    for (let r = from; r <= to; r++) next.add(r);
    selectedRows.value = next;
    return;
  }
  if (event.ctrlKey || event.metaKey) {
    const next = new Set(selectedRows.value);
    if (next.has(row)) next.delete(row);
    else next.add(row);
    selectedRows.value = next;
  } else {
    selectedRows.value = new Set([row]);
  }
  rowAnchor = row;
}

/** 選んだ行を、表示している値（保存していない編集を含む）のタブ区切りでクリップボードにコピーする。 */
async function copyRows() {
  const rows = [...selectedRows.value].sort((a, b) => a - b);
  if (rows.length === 0) return;
  const values = rows.map((r) =>
    target.value ? props.result.columns.map((_, c) => cellValue(r, c)) : props.result.rows[r],
  );
  const text = toTsv(copyWithHeader.value ? [props.result.columns, ...values] : values);
  try {
    await navigator.clipboard.writeText(text);
    copyNotice.value = { ok: true, text: msg.value.result.copied(rows.length) };
  } catch (e) {
    copyNotice.value = { ok: false, text: msg.value.result.copyFailed(e instanceof Error ? e.message : String(e)) };
  }
}

/** 行の右クリックメニュー。 */
const {
  menu: rowMenu,
  open: openMenu,
  close: closeRowMenu,
  onFocusOut: onRowMenuFocusOut,
} = useContextMenu<null>("rowMenuElement");

/** 行を右クリックしたら、選んでいない行ならその行だけを選んでから、メニューを出す。 */
function openRowMenu(row: number, event: MouseEvent) {
  if (!selectedRows.value.has(row)) {
    selectedRows.value = new Set([row]);
    rowAnchor = row;
    copyNotice.value = null;
  }
  void openMenu(null, event);
}

/** メニューを閉じて、表にフォーカスを戻す（Esc のとき）。 */
function leaveRowMenu() {
  closeRowMenu();
  focusGrid();
}

function copyFromMenu() {
  closeRowMenu();
  focusGrid();
  void copyRows();
}

/** 表示している行の並び（今のページの行のあとに、追加した行）。キーボードでの移動に使う。 */
const rowOrder = computed(() => [
  ...visibleRows.value.map((_, r) => ({ added: false, row: offset.value + r })),
  ...changes.value.inserts.map((_, i) => ({ added: true, row: i })),
]);

const isEditableColumn = (col: number) => !!target.value?.columns[col];
const isDeleted = (row: number) => !!changes.value.deleted[row];
const isUpdated = (row: number, col: number) => col in (changes.value.updates[row] ?? {});

/** 行の中の、そのセル（選んでいる・編集している）の列。その行になければ -1。行の v-memo に使う。 */
const colInRow = (cell: CellRef | null, row: number) => (cell && !cell.added && cell.row === row ? cell.col : -1);

/**
 * 行の保存していない変更を、比べられる値にする（変更のない行は ""）。行の v-memo に使う。
 * 行の変更はその場で書き換わるので、オブジェクトのままでは変わったことが分からない。
 */
function rowUpdatesKey(row: number): string {
  const updated = changes.value.updates[row];
  return updated ? JSON.stringify(updated) : "";
}

/** 結果の行のセルの、編集を反映した値。 */
function cellValue(row: number, col: number): CellValue {
  const updated = changes.value.updates[row];
  return updated && col in updated ? updated[col] : props.result.rows[row][col];
}

/** 追加した行のセルの値。値を入れていなければ undefined（DB の既定値）。 */
const addedValue = (index: number, col: number): EditValue | undefined => changes.value.inserts[index]?.[col];

function selectCell(cell: CellRef) {
  if (selectedRows.value.size > 0) {
    selectedRows.value = new Set();
    copyNotice.value = null;
  }
  if (!target.value) return;
  selected.value = cell;
}

function startEdit(cell: CellRef) {
  if (!target.value || props.editLocked || !isEditableColumn(cell.col)) return;
  if (!cell.added && isDeleted(cell.row)) return;
  selected.value = cell;
  const value = cell.added ? addedValue(cell.row, cell.col) : cellValue(cell.row, cell.col);
  draftStart = value === null || value === undefined ? "" : displayValue(value);
  editingCell.value = cell;
}

/**
 * 入力欄の値をセルに反映する。入力していなければ何もしない（開いて閉じただけで NULL のセルを空文字にしないように）。
 * NULL のセルで入力して空にしたときは、空文字にする。
 */
function commitEdit(value: string, touched: boolean) {
  const cell = editingCell.value;
  if (!cell) return;
  editingCell.value = null;
  if (touched) setCell(cell, value);
  focusGrid();
}

function cancelEdit() {
  editingCell.value = null;
  focusGrid();
}

function setCell(cell: CellRef, value: EditValue) {
  if (cell.added) {
    changes.value.inserts[cell.row][cell.col] = value;
    return;
  }
  setCellChange(changes.value, cell.row, cell.col, props.result.rows[cell.row][cell.col], value);
}

const canSetNull = computed(() => {
  const cell = selected.value;
  return !!cell && !props.editLocked && isEditableColumn(cell.col) && (cell.added || !isDeleted(cell.row));
});

function setNull() {
  if (canSetNull.value && selected.value) setCell(selected.value, null);
}

const selectedDeleted = computed(() => !!selected.value && !selected.value.added && isDeleted(selected.value.row));

/** 選んでいる行を削除する（もう一度押すと取り消す）。追加した行は、その場で取り除く。 */
function toggleDelete() {
  const cell = selected.value;
  if (!cell || props.editLocked) return;
  if (cell.added) {
    changes.value.inserts.splice(cell.row, 1);
    selected.value = null;
  } else if (isDeleted(cell.row)) {
    delete changes.value.deleted[cell.row];
  } else {
    changes.value.deleted[cell.row] = true;
  }
}

/** 行を追加し、最初の編集できるセルの編集を始める。 */
async function addRow() {
  if (!target.value || props.editLocked) return;
  changes.value.inserts.push({});
  const col = Math.max(0, target.value.columns.findIndex((c) => c !== null));
  await nextTick();
  scroller.value?.scrollTo({ top: scroller.value.scrollHeight });
  startEdit({ added: true, row: changes.value.inserts.length - 1, col });
}

function discard() {
  changes.value = emptyChanges();
  selected.value = null;
}

function focusGrid() {
  void nextTick(() => scroller.value?.focus({ preventScroll: true }));
}

/**
 * 表の上のキー操作。行を選んでいれば Ctrl+C（Mac は Cmd+C）でコピーする。
 * 編集できる結果では、矢印で選ぶセルを動かし、Enter / F2 で編集を始める。
 */
function onGridKeydown(event: KeyboardEvent) {
  if (event.target !== scroller.value) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c" && selectedRows.value.size > 0) {
    // マウスで文字を選んでいるときは、選んだ文字のコピー（ブラウザの既定）に任せる
    if (window.getSelection()?.isCollapsed === false) return;
    event.preventDefault();
    void copyRows();
    return;
  }
  const cell = selected.value;
  if (!target.value || !cell || editingCell.value) return;
  if (event.key === "Enter" || event.key === "F2") {
    event.preventDefault();
    startEdit(cell);
    return;
  }
  const order = rowOrder.value;
  const index = order.findIndex((r) => r.added === cell.added && r.row === cell.row);
  const move: Record<string, [number, number]> = {
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
  };
  const delta = move[event.key];
  if (!delta || index < 0) return;
  event.preventDefault();
  const next = order[Math.min(Math.max(index + delta[0], 0), order.length - 1)];
  const col = Math.min(Math.max(cell.col + delta[1], 0), props.result.columns.length - 1);
  selected.value = { ...next, col };
  void nextTick(() => scroller.value?.querySelector("td.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
}
</script>

<template>
  <div class="panel">
    <div v-if="result.columns.length > 0" class="flex items-center gap-2 text-[13px] text-muted-foreground">
      <template v-if="pageCount > 1">
        <Button variant="outline" size="xs" :disabled="page === 0" @click="goTo(page - 1)">
          <ChevronLeft />{{ msg.result.previous }}
        </Button>
        <span>{{ msg.result.range(offset + 1, offset + visibleRows.length, total) }}</span>
        <Button variant="outline" size="xs" :disabled="page === pageCount - 1" @click="goTo(page + 1)">
          {{ msg.result.next }}<ChevronRight />
        </Button>
      </template>
      <span v-if="copyNotice" :class="copyNotice.ok ? 'copied' : 'copy-error'" role="status">{{ copyNotice.text }}</span>
      <span v-else-if="selectedRows.size > 0">{{ msg.result.selected(selectedRows.size) }}</span>
      <span class="ml-auto">{{ msg.result.save }}</span>
      <Button
        variant="outline"
        size="xs"
        :disabled="exporting"
        :title="msg.result.saveCsv(total)"
        @click="emit('export', 'csv')"
      >
        <Download />CSV
      </Button>
      <Button
        variant="outline"
        size="xs"
        :disabled="exporting"
        :title="msg.result.saveJson(total)"
        @click="emit('export', 'json')"
      >
        <Download />JSON
      </Button>
    </div>
    <p v-if="saveNotice?.path" class="save-done" :title="saveNotice.path">
      <Check class="size-3.5 shrink-0" />
      <span class="truncate">{{ msg.result.saved(total, saveNotice.path) }}</span>
    </p>
    <!-- 保存の失敗は対処方法（ヒント）を目立たせる。実行のエラーとは別に出すので、実行のエラーを上書きしない -->
    <div v-else-if="saveNotice?.error" class="save-error" role="alert">
      <CircleAlert class="size-4 shrink-0" />
      <div class="min-w-0">
        <p v-if="saveNotice.error.hint" class="hint">{{ saveNotice.error.hint }}</p>
        <p class="message">{{ msg.result.saveFailed(saveNotice.error.message) }}</p>
      </div>
    </div>
    <div v-if="edit && result.columns.length > 0" class="edit-bar">
      <template v-if="target">
        <span class="truncate" :title="msg.result.editTargetTitle(target.tableSql)">{{ msg.result.editTarget(target.tableSql) }}</span>
        <Button variant="outline" size="xs" :disabled="editLocked" @click="addRow"><Plus />{{ msg.result.addRow }}</Button>
        <Button
          variant="outline"
          size="xs"
          :disabled="!canSetNull"
          :title="msg.result.setNullTitle"
          @click="setNull"
        >
          {{ msg.result.setNull }}
        </Button>
        <Button variant="outline" size="xs" :disabled="!selected || editLocked" @click="toggleDelete">
          <Undo2 v-if="selectedDeleted" /><Trash2 v-else />{{ selectedDeleted ? msg.result.undoDelete : msg.result.deleteRow }}
        </Button>
        <template v-if="pendingCount > 0">
          <span class="pending">{{ msg.result.pending(pendingCount) }}</span>
          <Button size="xs" :disabled="editLocked" @click="emit('save')"><Save />{{ msg.result.saveChanges }}</Button>
          <Button variant="outline" size="xs" :disabled="editLocked" @click="discard">{{ msg.result.discardChanges }}</Button>
        </template>
      </template>
      <span v-else-if="edit.status === 'checking'">{{ msg.result.checking }}</span>
      <span v-else-if="edit.status === 'unavailable'" class="reason">{{ msg.result.readOnly(edit.reason) }}</span>
    </div>
    <div
      ref="scroller"
      class="result"
      tabindex="0"
      :aria-label="target ? msg.result.tableEditable : msg.result.table"
      @keydown="onGridKeydown"
    >
      <table
        v-if="result.columns.length > 0"
        ref="table"
        :class="{ fixed: widths }"
        :style="widths ? { width: `${tableWidth}px` } : undefined"
      >
        <colgroup v-if="widths">
          <col v-for="(w, i) in widths" :key="i" :style="{ width: `${w}px` }" />
        </colgroup>
        <thead>
          <tr>
            <th class="rownum">#</th>
            <th
              v-for="(col, i) in result.columns"
              :key="i"
              :class="{ readonly: target && !isEditableColumn(i) }"
              :title="target && !isEditableColumn(i) ? msg.result.columnNotEditable : undefined"
            >
              {{ col }}
              <span
                class="col-resizer"
                aria-hidden="true"
                :title="msg.result.resizeColumn"
                @pointerdown.prevent="startColumnResize(i + 1, $event)"
              />
            </th>
          </tr>
        </thead>
        <tbody>
          <!--
            選択を動かすたびに最大 1000 行を描き直さないよう、行の表示が変わったときだけ描き直す（v-memo）。
            行の中で使う値を足したら、この配列にも足す
          -->
          <tr
            v-for="(row, r) in visibleRows"
            :key="offset + r"
            v-memo="[
              msg,
              row,
              target,
              result.columns,
              isDeleted(offset + r),
              selectedRows.has(offset + r),
              colInRow(selected, offset + r),
              colInRow(editingCell, offset + r),
              rowUpdatesKey(offset + r),
            ]"
            :class="{ deleted: isDeleted(offset + r), rowselected: selectedRows.has(offset + r) }"
            :aria-selected="selectedRows.has(offset + r)"
            @contextmenu.prevent="openRowMenu(offset + r, $event)"
          >
            <td
              class="rownum"
              :title="isDeleted(offset + r) ? msg.result.deletedTitle : msg.result.selectRow"
              @mousedown="$event.shiftKey && $event.preventDefault()"
              @click="onRowNumberClick(offset + r, $event)"
            >
              {{ isDeleted(offset + r) ? msg.result.deleted : offset + r + 1 }}
            </td>
            <!-- 編集できない結果では、セルごとに編集を反映した値を探さない（最大 1000 行を描くため） -->
            <template v-if="!target">
              <td v-for="(cell, c) in row" :key="c" :class="{ null: cell === null }" @click="selectCell({ added: false, row: offset + r, col: c })">
                {{ displayValue(cell) }}
              </td>
            </template>
            <template v-else>
              <td
                v-for="(_, c) in row"
                :key="c"
                :class="{
                  null: cellValue(offset + r, c) === null,
                  changed: isUpdated(offset + r, c),
                  selected: sameCell(selected, { added: false, row: offset + r, col: c }),
                  editing: sameCell(editingCell, { added: false, row: offset + r, col: c }),
                }"
                :title="isUpdated(offset + r, c) ? msg.result.unsaved : undefined"
                @click="selectCell({ added: false, row: offset + r, col: c })"
                @dblclick="startEdit({ added: false, row: offset + r, col: c })"
              >
                <CellEditor
                  v-if="sameCell(editingCell, { added: false, row: offset + r, col: c })"
                  :initial="draftStart"
                  :label="msg.result.cellLabel(result.columns[c])"
                  :is-null="cellValue(offset + r, c) === null"
                  @commit="commitEdit"
                  @cancel="cancelEdit"
                />
                <template v-else>{{ displayValue(cellValue(offset + r, c)) }}</template>
              </td>
            </template>
          </tr>
          <tr v-for="(insert, i) in changes.inserts" :key="`added-${i}`" class="added">
            <td class="rownum" :title="msg.result.addedTitle">{{ msg.result.added }}</td>
            <td
              v-for="(_, c) in result.columns"
              :key="c"
              :class="{
                null: insert[c] === null,
                default: insert[c] === undefined,
                selected: sameCell(selected, { added: true, row: i, col: c }),
                editing: sameCell(editingCell, { added: true, row: i, col: c }),
              }"
              @click="selectCell({ added: true, row: i, col: c })"
              @dblclick="startEdit({ added: true, row: i, col: c })"
            >
              <CellEditor
                v-if="sameCell(editingCell, { added: true, row: i, col: c })"
                :initial="draftStart"
                :label="msg.result.cellLabel(result.columns[c])"
                :is-null="insert[c] === null"
                @commit="commitEdit"
                @cancel="cancelEdit"
              />
              <template v-else>{{ insert[c] === undefined ? msg.result.defaultValue : displayValue(insert[c] ?? null) }}</template>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else class="m-3 text-sm">{{ msg.result.updated(result.numberOfRecordsUpdated) }}</p>
    </div>
    <div
      v-if="rowMenu"
      ref="rowMenuElement"
      class="app-menu"
      role="menu"
      tabindex="-1"
      :style="{ left: `${rowMenu.x}px`, top: `${rowMenu.y}px` }"
      @keydown.esc="leaveRowMenu"
      @focusout="onRowMenuFocusOut"
    >
      <button type="button" role="menuitem" @click.stop="copyFromMenu">
        <Copy class="size-3.5" />{{ msg.result.copy(selectedRows.size) }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
}
.save-done {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12px;
  color: var(--muted-foreground);
}
/* 実行のエラー欄（App.vue の .error）と同じ見た目にそろえる */
.save-error {
  display: flex;
  flex-shrink: 0;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid color-mix(in oklch, var(--destructive) 35%, transparent);
  border-radius: var(--radius);
  background: var(--destructive-muted);
  color: var(--destructive-foreground);
}
.save-error p {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.save-error .hint {
  font-weight: 600;
  margin-bottom: 4px;
}
.save-error .message {
  color: var(--muted-foreground);
  font-size: 12px;
}
/*
 * 枠は行数に合わせず、残りの高さいっぱいに広げる。macOS（WebKit）では、中身に合わせた高さに
 * 横スクロールバーの分が入らず、行が少ないとデータ行がスクロールバーに隠れるため
 */
.result {
  flex: 1;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
  min-height: 0;
}
table {
  border-collapse: separate;
  border-spacing: 0;
  font-family: ui-monospace, Consolas, monospace;
  font-size: 13px;
}
th,
td {
  border-right: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  padding: 3px 10px;
  white-space: nowrap;
  text-align: left;
}
th {
  position: sticky;
  top: 0;
  /* 編集中のセル（z-index: 1）より上に出す */
  z-index: 2;
  background: var(--muted);
  font-family: "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif;
  font-weight: 600;
}
/* 列幅を変えた後は固定の幅で表示し、収まらない値は … で省略する */
table.fixed {
  table-layout: fixed;
}
table.fixed th,
table.fixed td {
  overflow: hidden;
  text-overflow: ellipsis;
}
.col-resizer {
  position: absolute;
  top: 0;
  right: -3px;
  bottom: 0;
  width: 6px;
  cursor: col-resize;
  z-index: 1;
}
.col-resizer:hover {
  background: color-mix(in oklch, var(--primary) 40%, transparent);
}
tbody tr:hover td {
  background: var(--selection);
}
.rownum {
  color: var(--muted-foreground);
  text-align: right;
  cursor: pointer;
  user-select: none;
}
tbody tr.rowselected td {
  background: color-mix(in oklch, var(--primary) 22%, transparent);
}
tbody tr.rowselected td.rownum {
  color: var(--foreground);
  font-weight: 600;
}
.copied {
  color: var(--success);
}
.copy-error {
  color: var(--destructive-foreground);
}
td.null {
  color: var(--muted-foreground);
  font-style: italic;
}
.edit-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  font-size: 13px;
  color: var(--muted-foreground);
}
.edit-bar .pending {
  color: var(--warning);
  font-weight: 600;
}
.result:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
}
th.readonly {
  color: var(--muted-foreground);
  font-weight: 400;
}
/*
 * 編集の表示は、マウスを乗せた行や選んだ行の背景（上の tbody tr:hover td など）より後に書いて、隠れないようにする。
 * 変更したセルは色だけでなく、左端の線でも示す。
 */
tbody tr td.changed {
  background: var(--warning-muted);
  box-shadow: inset 3px 0 0 var(--warning);
}
tbody tr.added td:not(.rownum) {
  background: color-mix(in oklch, var(--success) 12%, transparent);
}
td.default {
  color: var(--muted-foreground);
  font-style: italic;
}
tbody tr.deleted td {
  text-decoration: line-through;
  color: var(--muted-foreground);
  background: var(--destructive-muted);
}
/* 削除する行を選んだときも、選んだことが分かるようにする */
tbody tr.deleted.rowselected td {
  background: color-mix(in oklch, var(--primary) 22%, var(--destructive-muted));
}
td.selected {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}
/* 列幅を狭めた列（table.fixed で td は overflow: hidden）でも、入力欄が切れないように前に出す */
table.fixed td.editing,
td.editing {
  position: relative;
  z-index: 1;
  overflow: visible;
  padding: 0;
}
.reason {
  overflow-wrap: anywhere;
}
</style>
