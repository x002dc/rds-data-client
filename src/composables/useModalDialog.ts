import { nextTick, useTemplateRef, watch } from "vue";

/**
 * `<dialog>` をモーダルで開閉する。`elementRef` は `<dialog>` に付けた `ref` の名前。
 * `isOpen` が true になったら開き、false になったら閉じる。開いたら `onOpened` を呼ぶ（入力欄にフォーカスを移すなど）。
 *
 * - 開くのは描画のあと（ダイアログの中身を v-if で出し分けていても、描いてから開くように）
 * - 閉じるのは `isOpen` が false になったその場で（部品の中の状態で開閉するなら、false にした直後に、ダイアログの外の
 *   要素へフォーカスを戻せるように。モーダルのダイアログが開いている間は、外の要素にフォーカスを移せない）。
 *   props で開閉するときは、親が描き直して props が変わったときに閉じる。閉じたあとにフォーカスを移すなら、
 *   `<dialog>` の close イベントを待つ
 */
export function useModalDialog(elementRef: string, isOpen: () => boolean, onOpened?: () => void) {
  const dialog = useTemplateRef<HTMLDialogElement>(elementRef);
  watch(
    isOpen,
    async (open) => {
      if (!open) {
        dialog.value?.close();
        return;
      }
      await nextTick();
      // 描くのを待つ間に閉じていたら開かない。開いているダイアログの showModal は例外になる
      if (!isOpen() || dialog.value?.open) return;
      dialog.value?.showModal();
      onOpened?.();
    },
    { flush: "sync" },
  );
}
