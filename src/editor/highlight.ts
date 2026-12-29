import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

/**
 * 実行した文を一時的に色付けする拡張。
 *
 * 選択範囲にすると、続けて文字を打ったときに文全体が置き換わってしまうため、
 * 選択は変えずに背景色だけを付ける。編集すると消える。
 */
export const setExecutedRange = StateEffect.define<{ from: number; to: number } | null>();

const mark = Decoration.mark({ class: "cm-executed" });

const executedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = tr.docChanged ? Decoration.none : value;
    for (const effect of tr.effects) {
      if (!effect.is(setExecutedRange)) continue;
      next =
        effect.value && effect.value.from < effect.value.to
          ? Decoration.set([mark.range(effect.value.from, effect.value.to)])
          : Decoration.none;
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const theme = EditorView.baseTheme({
  ".cm-executed": { backgroundColor: "var(--sql-executed)" },
});

export const executedHighlight = [executedField, theme];
