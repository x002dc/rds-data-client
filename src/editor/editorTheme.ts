import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/**
 * SQL エディタの見た目。色は globals.css の変数を使うので、ライトとダークの切り替えにそのまま追従する。
 *
 * vue-codemirror の外側の div は `display: contents` で箱を作らないため、枠や縮まない指定はエディタ本体（&）に付ける。
 * 高さは vue-codemirror の style で指定するので、ここでは指定しない（指定すると境界線のドラッグが効かなくなる）。
 */
const theme = EditorView.theme({
  "&": {
    flexShrink: "0",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius)",
    overflow: "hidden",
    backgroundColor: "var(--card)",
    color: "var(--foreground)",
    fontSize: "13px",
  },
  "&.cm-focused": { outline: "none", borderColor: "var(--ring)" },
  ".cm-content": {
    fontFamily: 'ui-monospace, "Cascadia Code", Consolas, monospace',
    caretColor: "var(--foreground)",
  },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  ".cm-gutters": {
    backgroundColor: "var(--card)",
    color: "var(--muted-foreground)",
    border: "none",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in oklch, var(--muted) 70%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--muted)", color: "var(--foreground)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "var(--sql-selection)" },
  // 選択範囲は、ふつうは文字の後ろに描かれ、カーソルのある行や実行した文の背景色に隠れてしまう。
  // 文字の手前に重ね（z-index は CodeMirror が style 属性で付けるので !important で上書きする）、クリックは下の文字に通す
  ".cm-selectionLayer": { zIndex: "100 !important", pointerEvents: "none" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: "var(--accent)",
    outline: "1px solid var(--border)",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "6px",
  },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--primary)",
    color: "var(--primary-foreground)",
  },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: "var(--sql-keyword)", fontWeight: "600" },
  { tag: [t.string, t.special(t.string)], color: "var(--sql-string)" },
  { tag: [t.number, t.bool, t.null], color: "var(--sql-number)" },
  { tag: [t.lineComment, t.blockComment, t.comment], color: "var(--sql-comment)", fontStyle: "italic" },
  { tag: [t.typeName, t.standard(t.name)], color: "var(--sql-number)" },
]);

export const editorTheme = [theme, syntaxHighlighting(highlight)];
