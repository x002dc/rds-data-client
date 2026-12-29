import { nextTick, onBeforeUnmount, shallowRef, useTemplateRef } from "vue";

/** メニューを出す位置と、そこに出したときの大きさ。 */
export interface MenuBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 画面の端で開いてもメニューが切れないように、画面（`viewport` の幅と高さ）の中へ寄せた位置。 */
export function fitInViewport(box: MenuBox, viewport: { width: number; height: number }): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(box.x, viewport.width - box.width)),
    y: Math.max(0, Math.min(box.y, viewport.height - box.height)),
  };
}

/**
 * メニューを出す位置。マウスで開いたらその位置、キーボード（メニューキーや Shift+F10、ボタンの Enter）で開いたときは
 * マウスの座標がないので、`anchor` の下に出す。`below` が true なら、マウスで開いても `anchor` の下に出す（⋯ ボタンなど）。
 * キーボードで開いたことは、押したボタンがない（button が -1。WebView2 は座標に要素の中ほどを入れてくる）か、
 * 座標が 0, 0（ボタンの Enter の click）で見分ける。
 */
export function menuPoint(event: MouseEvent, anchor: HTMLElement, below: boolean): { x: number; y: number } {
  const fromKeyboard = event.button === -1 || (event.clientX === 0 && event.clientY === 0);
  if (!below && !fromKeyboard) return { x: event.clientX, y: event.clientY };
  const rect = anchor.getBoundingClientRect();
  return { x: rect.left, y: rect.bottom };
}

/**
 * 右クリックメニューの開閉。`item` はメニューの対象（右クリックしたタブ・ノードなど）。
 *
 * - 開いたら画面の中へ寄せ、押せる最初の項目（なければメニュー自身）にフォーカスを移す
 * - メニューの外をクリックしたとき、フォーカスがメニューの外へ出たとき（`onFocusOut`）に閉じる
 * - 部品が消えるときも閉じる（window のリスナーを残さない）
 *
 * `elementRef` はメニューの要素に付けた `ref` の名前。メニューには tabindex="-1" と `@focusout="onFocusOut"` も付ける。
 * tabindex があると、クリックしてもボタンにフォーカスが移らない WebKit でもフォーカスがメニューに残り、click の前に閉じない。
 */
export function useContextMenu<T>(elementRef: string) {
  /** 開いているメニュー。`node` は閉じたあとにフォーカスを戻す要素。null なら閉じている。 */
  const menu = shallowRef<{ item: T; x: number; y: number; node: HTMLElement } | null>(null);
  const element = useTemplateRef<HTMLElement>(elementRef);

  /** `event`（contextmenu や click）の位置にメニューを開く。`node` を省くと、イベントの要素に戻す。 */
  async function open(item: T, event: MouseEvent, options: { node?: HTMLElement; below?: boolean } = {}) {
    const anchor = event.currentTarget as HTMLElement;
    const node = options.node ?? anchor;
    const point = menuPoint(event, anchor, options.below ?? false);
    const opened = { item, ...point, node };
    menu.value = opened;
    await nextTick();
    const el = element.value;
    // 描くまでの間に閉じたり、別のメニューを開いたりしていたら何もしない
    if (!el || menu.value !== opened) return;
    const { width, height } = el.getBoundingClientRect();
    menu.value = {
      ...opened,
      ...fitInViewport({ ...point, width, height }, { width: window.innerWidth, height: window.innerHeight }),
    };
    (el.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? el).focus();
    window.addEventListener("click", close, { once: true });
  }

  function close() {
    window.removeEventListener("click", close);
    menu.value = null;
  }

  /** メニューを閉じて、開いた要素（`node`）にフォーカスを戻す（Esc のときなど）。 */
  function leave() {
    menu.value?.node.focus();
    close();
  }

  /** フォーカスがメニューの外へ出たら閉じる（Tab で離れたときにメニューが残らないように）。 */
  function onFocusOut(event: FocusEvent) {
    if (!element.value?.contains(event.relatedTarget as Node | null)) close();
  }

  onBeforeUnmount(close);
  return { menu, open, close, leave, onFocusOut };
}
