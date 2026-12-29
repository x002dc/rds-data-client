import { computed, ref } from "vue";

/**
 * トランザクションの状態。トランザクションはアプリ全体で 1 つで、その間は始めたタブ（tabId）でだけ実行できる。
 * - commitUncertain: COMMIT の応答を受け取れず、コミットされたかどうか分からない
 * - rollbackFailed: ROLLBACK に失敗し、画面の状態だけを破棄できるようにしている
 */
type TransactionState =
  | { kind: "none" }
  | { kind: "active"; id: string; tabId: string; commitUncertain: boolean; rollbackFailed: boolean };

/**
 * トランザクションの状態を持つ。書き換えは startTransaction / endTransaction / markTransaction だけで行う
 * （状態の組み合わせが食い違わないように）。
 */
export function useTransaction() {
  const transaction = ref<TransactionState>({ kind: "none" });
  const active = computed(() => (transaction.value.kind === "active" ? transaction.value : null));

  function startTransaction(id: string, tabId: string) {
    transaction.value = { kind: "active", id, tabId, commitUncertain: false, rollbackFailed: false };
  }

  function endTransaction() {
    transaction.value = { kind: "none" };
  }

  /** 続いているトランザクションに、COMMIT の結果が不明・ROLLBACK に失敗した、の印を付ける。 */
  function markTransaction(flag: "commitUncertain" | "rollbackFailed") {
    if (transaction.value.kind === "active") transaction.value = { ...transaction.value, [flag]: true };
  }

  return {
    transactionId: computed(() => active.value?.id ?? null),
    transactionTabId: computed(() => active.value?.tabId ?? null),
    commitUncertain: computed(() => active.value?.commitUncertain ?? false),
    rollbackFailed: computed(() => active.value?.rollbackFailed ?? false),
    startTransaction,
    endTransaction,
    markTransaction,
  };
}
