import { ref } from "vue";
import { useStorage } from "@vueuse/core";

/**
 * アプリ全体の設定。画面右上の ⚙（設定）で変える。端末に保存するかは設定ごとに決める（各設定のコメントを参照）。
 * 複数の画面で同じ値を使うので、モジュールで 1 つだけ作る。
 */

/** 結果の行をコピーするときに、1 行目に列名を付けるか。初期状態は付けない。 */
export const copyWithHeader = useStorage("rds-data-client.copyWithHeader", false);

/** CSV に書き出すとき、表計算ソフトで数式として動く値の先頭に `'` を付けるか。初期状態は付ける（安全なほう）。 */
export const csvFormulaGuard = useStorage("rds-data-client.csvFormulaGuard", true);

/** 左のツリーと実行先のデータベースの選択肢に、システム用のデータベースも表示するか。保存はしない（起動するたびに表示しない状態に戻る）。 */
export const includeSystem = ref(false);
