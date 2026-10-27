import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useResizableWidths } from "../src/lib/useResizableWidths";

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
});
