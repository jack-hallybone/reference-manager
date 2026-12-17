import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import {
  KEYBOARD_STEP,
  useResizableWidths,
} from "../src/lib/useResizableWidths";

function fakeStart(clientX: number) {
  return { clientX, preventDefault: () => {} } as unknown as ReactPointerEvent;
}

function move(clientX: number) {
  window.dispatchEvent(new PointerEvent("pointermove", { clientX }));
}

describe("useResizableWidths", () => {
  it("adds the pointer's horizontal travel to the dragged track's width", () => {
    const { result } = renderHook(() => useResizableWidths({ a: 100, b: 200 }));
    act(() => result.current.startDrag("a", fakeStart(10)));
    act(() => move(40));
    expect(result.current.widths).toEqual({ a: 130, b: 200 });
  });

  it("stops tracking the pointer after pointerup", () => {
    const { result } = renderHook(() => useResizableWidths({ a: 100 }));
    act(() => result.current.startDrag("a", fakeStart(10)));
    act(() => move(40));
    act(() => window.dispatchEvent(new PointerEvent("pointerup")));
    act(() => move(1000));
    expect(result.current.widths.a).toBe(130);
  });

  it("inverts travel for a track anchored to the right of its handle", () => {
    const { result } = renderHook(() => useResizableWidths({ a: 100 }));
    act(() => result.current.startDrag("a", fakeStart(10), true));
    act(() => move(40)); // +30 travel, inverted
    expect(result.current.widths.a).toBe(70);
  });

  it("clamps to the given min and max", () => {
    const { result } = renderHook(() =>
      useResizableWidths({ a: 100 }, { min: 80, max: 120 }),
    );
    act(() => result.current.startDrag("a", fakeStart(0)));
    act(() => move(1000));
    expect(result.current.widths.a).toBe(120);
    act(() => move(-1000));
    expect(result.current.widths.a).toBe(80);
  });

  it("moves a focused handle with Left and Right, inverted and clamped as a drag is", () => {
    const { result } = renderHook(() =>
      useResizableWidths({ a: 100, b: 100 }, { min: 80, max: 120 }),
    );
    const press = (key: string) =>
      ({ key, preventDefault: () => {} }) as unknown as ReactKeyboardEvent;
    act(() => result.current.resizeByKey("a", press("ArrowRight")));
    expect(result.current.widths.a).toBe(100 + KEYBOARD_STEP);
    act(() => result.current.resizeByKey("a", press("ArrowRight")));
    expect(result.current.widths.a).toBe(120);
    act(() => result.current.resizeByKey("b", press("ArrowRight"), true));
    expect(result.current.widths.b).toBe(100 - KEYBOARD_STEP);
    act(() => result.current.resizeByKey("b", press("Enter")));
    expect(result.current.widths.b).toBe(100 - KEYBOARD_STEP);
  });

  it("gives a handle the value attributes a focusable separator needs", () => {
    const { result } = renderHook(() =>
      useResizableWidths({ a: 100 }, { min: 80, max: 120 }),
    );
    expect(result.current.handleProps("a", "Resize A")).toMatchObject({
      role: "separator",
      "aria-label": "Resize A",
      "aria-valuemin": 80,
      "aria-valuemax": 120,
      "aria-valuenow": 100,
      tabIndex: 0,
    });
  });
});
