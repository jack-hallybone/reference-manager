import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

/** How far one press of Left or Right moves a handle. */
export const KEYBOARD_STEP = 16;

/** Drag-to-resize for named tracks: after startDrag(key, e), each pointer move adds its horizontal travel to that track's starting width, clamped to [min, max]; `invert` is for a track anchored right of its handle, where dragging right shrinks it. A focused handle also moves with Left and Right (resizeByKey), and handleProps gives it the attributes a focusable separator needs. */
export function useResizableWidths<K extends string>(
  initial: Record<K, number>,
  { min = 60, max = 640 }: { min?: number; max?: number } = {},
) {
  const [widths, setWidths] = useState(initial);
  const drag = useRef<{
    key: K;
    startX: number;
    startWidth: number;
    invert: boolean;
  } | null>(null);

  useEffect(() => {
    function onMove(e: PointerEvent) {
      const current = drag.current;
      if (!current) return;
      const delta = e.clientX - current.startX;
      const next = Math.min(
        max,
        Math.max(min, current.startWidth + (current.invert ? -delta : delta)),
      );
      setWidths((w) => ({ ...w, [current.key]: next }));
    }
    function onUp() {
      drag.current = null;
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [min, max]);

  function startDrag(key: K, e: ReactPointerEvent, invert = false) {
    e.preventDefault();
    drag.current = { key, startX: e.clientX, startWidth: widths[key], invert };
  }

  /** Left and Right move the handle KEYBOARD_STEP px that way, as a drag would; any other key is left alone. */
  function resizeByKey(key: K, e: ReactKeyboardEvent, invert = false) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const delta = e.key === "ArrowRight" ? KEYBOARD_STEP : -KEYBOARD_STEP;
    setWidths((w) => ({
      ...w,
      [key]: Math.min(max, Math.max(min, w[key] + (invert ? -delta : delta))),
    }));
  }

  /** Everything a resize handle needs to be dragged, focused and moved with the arrow keys. */
  function handleProps(key: K, label: string, invert = false) {
    return {
      role: "separator",
      "aria-orientation": "vertical",
      "aria-label": label,
      "aria-valuemin": min,
      "aria-valuemax": max,
      "aria-valuenow": widths[key],
      tabIndex: 0,
      onPointerDown: (e: ReactPointerEvent) => startDrag(key, e, invert),
      onKeyDown: (e: ReactKeyboardEvent) => resizeByKey(key, e, invert),
    } as const;
  }

  return { widths, startDrag, resizeByKey, handleProps };
}
