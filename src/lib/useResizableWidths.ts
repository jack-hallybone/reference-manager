import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

/** Drag-to-resize for named tracks: after startDrag(key, e), each pointer move adds its horizontal travel to that track's starting width, clamped to [min, max]; `invert` is for a track anchored right of its handle, where dragging right shrinks it. */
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

  return { widths, startDrag };
}
