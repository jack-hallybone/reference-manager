import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** Rows drawn above and below the visible ones, so a quick scroll doesn't show blank space before the next render. */
const BUFFER_ROWS = 12;
/** Rows drawn before the list has been measured, and wherever it can't be (jsdom lays nothing out). */
const UNMEASURED_ROWS = 100;
/** A row's height until one has been measured: only sizes the space below the first UNMEASURED_ROWS. */
const ESTIMATED_ROW_HEIGHT = 30;

interface View {
  scrollTop: number;
  /** The scroller's visible height. */
  height: number;
  /** Where the list starts inside the scroller's content, below the sticky column labels. */
  listTop: number;
  rowHeight: number;
}

/**
 * Draws only the rows of a long list that are on screen, plus a few either side: a library of thousands of references otherwise renders, lays out and re-renders every row on every click, keystroke and search. Every row must be the same height. Padding above and below the drawn rows (paddingTop, paddingBottom) keeps the scrollbar and positions as they'd be with every row drawn.
 *
 * `start` is always even, so a zebra stripe set by :nth-child stays on the same rows as the window moves.
 */
export function useRowWindow(count: number) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [view, setView] = useState<View>({
    scrollTop: 0,
    height: 0,
    listTop: 0,
    rowHeight: 0,
  });
  // Set once a row beyond the unmeasured window is asked for where nothing can be measured, so it can still be reached.
  const [drawAll, setDrawAll] = useState(false);

  const measure = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const list = listRef.current;
    const listTop = list
      ? list.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop
      : 0;
    const rowHeight =
      list?.querySelector<HTMLElement>('[role="option"]')?.offsetHeight ?? 0;
    setView((current) => {
      const next = {
        scrollTop: scroller.scrollTop,
        height: scroller.clientHeight,
        listTop,
        rowHeight: rowHeight || current.rowHeight,
      };
      return next.scrollTop === current.scrollTop &&
        next.height === current.height &&
        next.listTop === current.listTop &&
        next.rowHeight === current.rowHeight
        ? current
        : next;
    });
  }, []);

  // Before paint, whenever the number of rows changes (a search, a sort that filters, a load): a shorter list may also have clamped the scroll position.
  useLayoutEffect(measure, [measure, count]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.addEventListener("scroll", measure, { passive: true });
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    resize?.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", measure);
      resize?.disconnect();
    };
  }, [measure]);

  const measured = view.height > 0 && view.rowHeight > 0;
  let start = 0;
  let end = drawAll ? count : Math.min(count, UNMEASURED_ROWS);
  if (measured && !drawAll) {
    const top = view.scrollTop - view.listTop;
    const visible = Math.ceil(view.height / view.rowHeight);
    end = Math.min(
      count,
      Math.max(0, Math.floor(top / view.rowHeight)) + visible + BUFFER_ROWS,
    );
    start = Math.max(
      0,
      Math.min(
        Math.floor(top / view.rowHeight) - BUFFER_ROWS,
        end - visible - 2 * BUFFER_ROWS,
      ),
    );
    start -= start % 2;
  }
  const rowHeight = measured ? view.rowHeight : ESTIMATED_ROW_HEIGHT;

  /** Makes row `index` drawn: true if it already is; otherwise scrolls just far enough to bring it on screen and returns false, and it is drawn on the next render. */
  function reveal(index: number): boolean {
    if (index >= start && index < end) return true;
    const scroller = scrollerRef.current;
    if (!measured || !scroller) {
      setDrawAll(true);
      return false;
    }
    scroller.scrollTop =
      index < start
        ? index * view.rowHeight
        : view.listTop + (index + 1) * view.rowHeight - view.height;
    setView((current) => ({ ...current, scrollTop: scroller.scrollTop }));
    return false;
  }

  return {
    scrollerRef,
    listRef,
    start,
    end,
    paddingTop: start * rowHeight,
    paddingBottom: (count - end) * rowHeight,
    reveal,
  };
}
