/** 絞り込み付きの選択欄（FilterSelect）の選択肢。 */
export interface SelectOption {
  value: string;
  label: string;
  /** `label` を切り詰めているときの全文。絞り込みでも、こちらから探す。 */
  title?: string;
}

/** 空白で区切った語がすべて含まれる選択肢（大文字と小文字は区別しない）。 */
export function filterOptions(options: SelectOption[], query: string): SelectOption[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return options;
  return options.filter((o) => {
    const text = (o.title ?? o.label).toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
