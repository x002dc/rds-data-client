/**
 * ポインターのドラッグを追う（境界線や列幅のつまみを動かすため）。`event` は pointerdown で、その要素がポインターを捕まえる。
 * 動くたびに、押した位置からの移動量で `onMove` を呼び、離したとき（捕まえられなくなったときも）に `onEnd` を呼ぶ。
 */
export function trackPointerDrag(
  event: PointerEvent,
  onMove: (dx: number, dy: number) => void,
  onEnd?: () => void,
): void {
  const handle = event.currentTarget as HTMLElement;
  const { clientX: startX, clientY: startY } = event;
  handle.setPointerCapture(event.pointerId);
  const move = (e: PointerEvent) => onMove(e.clientX - startX, e.clientY - startY);
  const end = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", end);
    handle.removeEventListener("lostpointercapture", end);
    onEnd?.();
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("lostpointercapture", end);
}
