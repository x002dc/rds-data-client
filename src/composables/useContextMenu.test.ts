import { describe, expect, it } from "vitest";
import { fitInViewport, menuPoint } from "./useContextMenu";

describe("fitInViewport", () => {
  const viewport = { width: 800, height: 600 };

  it("画面に収まるなら、そのままの位置にする", () => {
    expect(fitInViewport({ x: 100, y: 200, width: 150, height: 100 }, viewport)).toEqual({ x: 100, y: 200 });
  });

  it("右端・下端からはみ出すなら、画面の中へ寄せる", () => {
    expect(fitInViewport({ x: 750, y: 580, width: 150, height: 100 }, viewport)).toEqual({ x: 650, y: 500 });
  });

  it("画面より大きいメニューは、左上をそろえる（左・上にははみ出さない）", () => {
    expect(fitInViewport({ x: 100, y: 100, width: 900, height: 700 }, viewport)).toEqual({ x: 0, y: 0 });
  });
});

describe("menuPoint", () => {
  const anchor = { getBoundingClientRect: () => ({ left: 10, bottom: 40 }) } as HTMLElement;
  const event = (clientX: number, clientY: number, button = 2) => ({ clientX, clientY, button }) as MouseEvent;

  it("マウスで開いたら、その位置に出す", () => {
    expect(menuPoint(event(120, 80), anchor, false)).toEqual({ x: 120, y: 80 });
  });

  it("キーボードで開いた（座標が 0, 0）ときは、要素の下に出す", () => {
    expect(menuPoint(event(0, 0, 0), anchor, false)).toEqual({ x: 10, y: 40 });
  });

  it("キーボードで開いた（WebView2: 押したボタンがなく、座標は要素の中ほど）ときも、要素の下に出す", () => {
    expect(menuPoint(event(120, 30, -1), anchor, false)).toEqual({ x: 10, y: 40 });
  });

  it("要素の下に出すと決めたら（⋯ ボタン）、マウスで開いても要素の下に出す", () => {
    expect(menuPoint(event(120, 80), anchor, true)).toEqual({ x: 10, y: 40 });
  });
});
