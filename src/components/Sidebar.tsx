import {
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Tag } from "lucide-react";
import { CITEKEY_DRAG_TYPE } from "../lib/entry";
import type { TagNode } from "../lib/tags";
import type { Selection } from "../lib/selection";
import { useCollapsedTags } from "../lib/useCollapsedTags";

interface SidebarProps {
  /** The library switcher (see LibrarySwitcher), above everything else here; omit it where a host shows the library itself. */
  libraryMenu?: ReactNode;
  /** The library's file problems and blocked saves, behind an Issues button shown only when there are any. */
  issuesCount: number;
  onShowIssues: () => void;
  tagTree: TagNode[];
  untaggedCount: number;
  totalCount: number;
  selection: Selection;
  /** "All references" / "Untagged": always a plain, single choice. */
  onSelect: (selection: Selection) => void;
  /** A tag was clicked: plain replaces the tag filter with just this one; additive (Ctrl/Cmd) adds or removes it from the current one. */
  onSelectTag: (path: string, additive: boolean) => void;
  /** One or more entries were dragged from the list onto this tag; add it to all of them rather than replacing whatever they already carry. */
  onDropTag: (citekeys: string[], path: string) => void;
  /** Where the collapsed tags are remembered, one set per library; left out, they are forgotten on reload. */
  collapseKey?: string;
}

export function Sidebar({
  libraryMenu,
  issuesCount,
  onShowIssues,
  tagTree,
  untaggedCount,
  totalCount,
  selection,
  onSelect,
  onSelectTag,
  onDropTag,
  collapseKey,
}: SidebarProps) {
  const { collapsed, toggle } = useCollapsedTags(collapseKey);
  // A tag with tags under it heads a branch of the tree; one with none, at the top level, is one of a flowing list beneath, which takes far less room than a row each.
  const branches = tagTree.filter((node) => node.children.length > 0);
  const loose = tagTree.filter((node) => node.children.length === 0);
  return (
    <nav className="rm-sidebar panel raised" aria-label="Library">
      {libraryMenu && <div className="rm-pane-header">{libraryMenu}</div>}
      {issuesCount > 0 && (
        <button
          type="button"
          className="ghost compact rm-issues-button"
          onClick={onShowIssues}
        >
          <AlertTriangle size={14} aria-hidden="true" />
          Issues <span className="badge warning">{issuesCount}</span>
        </button>
      )}
      <div className="rm-tag-scroll">
        <ul className="list rm-tag-tree" role="tree" aria-label="Tags">
          <TreeRow
            label="All references"
            count={totalCount}
            depth={0}
            selected={selection.kind === "all"}
            onActivate={() => onSelect({ kind: "all" })}
          />
          <TreeRow
            label="Untagged"
            count={untaggedCount}
            depth={0}
            selected={selection.kind === "untagged"}
            onActivate={() => onSelect({ kind: "untagged" })}
          />
          {branches.map((node) => (
            <TagRow
              key={node.path}
              node={node}
              depth={0}
              selection={selection}
              collapsed={collapsed}
              onToggle={toggle}
              onSelectTag={onSelectTag}
              onDropTag={onDropTag}
            />
          ))}
        </ul>
        {loose.length > 0 && (
          <div className="rm-tag-chips" role="group" aria-label="Other tags">
            {loose.map((node) => (
              <TagChip
                key={node.path}
                node={node}
                selected={
                  selection.kind === "tag" &&
                  selection.paths.includes(node.path)
                }
                onSelectTag={onSelectTag}
                onDropTag={onDropTag}
              />
            ))}
          </div>
        )}
      </div>
    </nav>
  );
}

function TagRow({
  node,
  depth,
  selection,
  collapsed,
  onToggle,
  onSelectTag,
  onDropTag,
}: {
  node: TagNode;
  depth: number;
  selection: Selection;
  collapsed: ReadonlySet<string>;
  onToggle: (path: string, open?: boolean) => void;
  onSelectTag: (path: string, additive: boolean) => void;
  onDropTag: (citekeys: string[], path: string) => void;
}) {
  const hasChildren = node.children.length > 0;
  const expanded = hasChildren ? !collapsed.has(node.path) : undefined;
  return (
    <>
      <TreeRow
        label={node.name}
        count={node.count}
        depth={depth}
        isTag
        expanded={expanded}
        onToggle={(open) => onToggle(node.path, open)}
        selected={
          selection.kind === "tag" && selection.paths.includes(node.path)
        }
        onActivate={(additive) => onSelectTag(node.path, additive)}
        onDropTag={(citekeys) => onDropTag(citekeys, node.path)}
      />
      {expanded &&
        node.children.map((child) => (
          <TagRow
            key={child.path}
            node={child}
            depth={depth + 1}
            selection={selection}
            collapsed={collapsed}
            onToggle={onToggle}
            onSelectTag={onSelectTag}
            onDropTag={onDropTag}
          />
        ))}
    </>
  );
}

/** What a tag needs to take references dragged from the list: the drop handlers, and whether a drag is over it now. */
function useTagDrop(onDropTag?: (citekeys: string[]) => void) {
  const [dragOver, setDragOver] = useState(false);
  const handlers = {
    onDragOver: (e: DragEvent) => {
      if (!onDropTag || !e.dataTransfer.types.includes(CITEKEY_DRAG_TYPE))
        return;
      e.preventDefault();
      setDragOver(true);
    },
    onDragLeave: () => setDragOver(false),
    onDrop: (e: DragEvent) => {
      if (!onDropTag) return;
      const raw = e.dataTransfer.getData(CITEKEY_DRAG_TYPE);
      if (!raw) return;
      e.preventDefault();
      setDragOver(false);
      let citekeys: unknown;
      try {
        citekeys = JSON.parse(raw);
      } catch {
        return;
      }
      if (Array.isArray(citekeys) && citekeys.length) {
        onDropTag(citekeys as string[]);
      }
    },
  };
  return { dragOver, handlers };
}

/** A top-level tag with no tags under it, in the flowing list below the tree: selected like a tree row (Ctrl/Cmd-click adds it to the filter), and a drop target the same. */
function TagChip({
  node,
  selected,
  onSelectTag,
  onDropTag,
}: {
  node: TagNode;
  selected: boolean;
  onSelectTag: (path: string, additive: boolean) => void;
  onDropTag: (citekeys: string[], path: string) => void;
}) {
  const { dragOver, handlers } = useTagDrop((citekeys) =>
    onDropTag(citekeys, node.path),
  );
  return (
    <button
      type="button"
      className={`rm-tag-chip${dragOver ? " rm-drop-target" : ""}`}
      aria-pressed={selected}
      title={`${node.name}: ${node.count} reference${node.count === 1 ? "" : "s"}`}
      onClick={(e) => onSelectTag(node.path, e.ctrlKey || e.metaKey)}
      {...handlers}
    >
      <span className="truncate">{node.name}</span>
      <span className="rm-count text-xs">{node.count}</span>
    </button>
  );
}

function TreeRow({
  label,
  count,
  depth,
  isTag = false,
  expanded,
  onToggle,
  selected,
  onActivate,
  onDropTag,
}: {
  label: string;
  count: number;
  depth: number;
  /** Marks the row with a tag icon — "All references" and "Untagged" aren't tags. */
  isTag?: boolean;
  /** Set only on a tag with nested tags: whether they show under it. */
  expanded?: boolean;
  /** Flips `expanded`, or sets it when `open` is given (the arrow keys). */
  onToggle?: (open?: boolean) => void;
  selected: boolean;
  /** `additive` for Ctrl/Cmd, which "All references" and "Untagged" ignore. */
  onActivate: (additive: boolean) => void;
  /** Only tag rows accept a dropped selection — "All references" and "Untagged" aren't tags to add. */
  onDropTag?: (citekeys: string[]) => void;
}) {
  const { dragOver, handlers } = useTagDrop(onDropTag);
  return (
    <li
      role="treeitem"
      aria-selected={selected}
      aria-expanded={expanded}
      tabIndex={0}
      className={`list-item rm-tree-item${dragOver ? " rm-drop-target" : ""}`}
      style={{ "--rm-tree-depth": depth } as CSSProperties}
      onClick={(e) => onActivate(e.ctrlKey || e.metaKey)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onActivate(e.ctrlKey || e.metaKey);
        } else if (
          expanded !== undefined &&
          (e.key === "ArrowRight" || e.key === "ArrowLeft")
        ) {
          // The tree pattern's keys: Right opens a collapsed tag, Left closes an open one.
          e.preventDefault();
          onToggle?.(e.key === "ArrowRight");
        }
      }}
      {...handlers}
    >
      {expanded !== undefined ? (
        // Not a button of its own: the row is the tree item a keyboard reaches, and its arrow keys do the same.
        <span
          className="rm-tree-toggle"
          aria-hidden="true"
          title={expanded ? "Collapse" : "Expand"}
          onClick={(e) => {
            e.stopPropagation();
            onToggle?.();
          }}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
      ) : (
        isTag && <Tag className="rm-tree-icon" size={12} aria-hidden="true" />
      )}
      <span className="grow truncate">{label}</span>
      <span className="rm-count text-xs">{count}</span>
    </li>
  );
}
