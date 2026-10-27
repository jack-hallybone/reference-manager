import { useState, type CSSProperties, type ReactNode } from "react";
import { AlertTriangle, Tag } from "lucide-react";
import { CITEKEY_DRAG_TYPE } from "../lib/entry";
import type { TagNode } from "../lib/tags";
import type { Selection } from "../lib/selection";
import { AppFooter } from "./AppFooter";

interface SidebarProps {
  /** The library button (see LibraryMenu), above everything else here; omit it where a host shows the library itself. */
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
}: SidebarProps) {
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
      <ul className="list rm-tag-tree" role="tree" aria-label="Tags">
        <TreeRow
          label="All references"
          count={totalCount}
          depth={0}
          selected={selection.kind === "all"}
          onActivate={() => onSelect({ kind: "all" })}
        />
        {tagTree.map((node) => (
          <TagRow
            key={node.path}
            node={node}
            depth={0}
            selection={selection}
            onSelectTag={onSelectTag}
            onDropTag={onDropTag}
          />
        ))}
        <TreeRow
          label="Untagged"
          count={untaggedCount}
          depth={0}
          selected={selection.kind === "untagged"}
          onActivate={() => onSelect({ kind: "untagged" })}
        />
      </ul>
      <AppFooter />
    </nav>
  );
}

function TagRow({
  node,
  depth,
  selection,
  onSelectTag,
  onDropTag,
}: {
  node: TagNode;
  depth: number;
  selection: Selection;
  onSelectTag: (path: string, additive: boolean) => void;
  onDropTag: (citekeys: string[], path: string) => void;
}) {
  return (
    <>
      <TreeRow
        label={node.name}
        count={node.count}
        depth={depth}
        isTag
        selected={
          selection.kind === "tag" && selection.paths.includes(node.path)
        }
        onActivate={(additive) => onSelectTag(node.path, additive)}
        onDropTag={(citekeys) => onDropTag(citekeys, node.path)}
      />
      {node.children.map((child) => (
        <TagRow
          key={child.path}
          node={child}
          depth={depth + 1}
          selection={selection}
          onSelectTag={onSelectTag}
          onDropTag={onDropTag}
        />
      ))}
    </>
  );
}

function TreeRow({
  label,
  count,
  depth,
  isTag = false,
  selected,
  onActivate,
  onDropTag,
}: {
  label: string;
  count: number;
  depth: number;
  /** Marks the row with a tag icon — "All references" and "Untagged" aren't tags. */
  isTag?: boolean;
  selected: boolean;
  /** `additive` for Ctrl/Cmd, which "All references" and "Untagged" ignore. */
  onActivate: (additive: boolean) => void;
  /** Only tag rows accept a dropped selection — "All references" and "Untagged" aren't tags to add. */
  onDropTag?: (citekeys: string[]) => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  return (
    <li
      role="treeitem"
      aria-selected={selected}
      tabIndex={0}
      className={`list-item rm-tree-item${dragOver ? " rm-drop-target" : ""}`}
      style={{ "--rm-tree-depth": depth } as CSSProperties}
      onClick={(e) => onActivate(e.ctrlKey || e.metaKey)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onActivate(e.ctrlKey || e.metaKey);
        }
      }}
      onDragOver={(e) => {
        if (!onDropTag || !e.dataTransfer.types.includes(CITEKEY_DRAG_TYPE))
          return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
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
      }}
    >
      {isTag && <Tag className="rm-tree-icon" size={12} aria-hidden="true" />}
      <span className="grow truncate">{label}</span>
      <span className="rm-count text-xs">{count}</span>
    </li>
  );
}
