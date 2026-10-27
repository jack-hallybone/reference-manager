// The sidebar's tag tree is built fresh from the current entries every reload, so renaming a tag's prefix (library.ts) needs no separate tree-editing path.

import { TAG_HIERARCHY, tagAncestors } from "./bib-core";
import type { ReferenceEntry } from "./entry";

export interface TagNode {
  name: string; // this segment only, e.g. "chapter2"
  path: string; // full path, e.g. "phd/chapter2"
  count: number; // entries tagged with this node or a descendant
  children: TagNode[];
}

// checkTag's limit on a tag this app writes. A longer one came from another tool and is shown whole, as one leaf: split into a folder per level, a crafted one thousands of levels deep took seconds to build on every reload.
const MAX_TREE_TAG_LEN = 200;

export function buildTagTree(entries: readonly ReferenceEntry[]): TagNode[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const seen = new Set<string>();
    for (const tag of entry.tags) {
      if (tag.length > MAX_TREE_TAG_LEN) seen.add(tag);
      else for (const ancestor of tagAncestors(tag)) seen.add(ancestor);
    }
    for (const path of seen) counts.set(path, (counts.get(path) ?? 0) + 1);
  }

  const nodes = new Map<string, TagNode>();
  const roots: TagNode[] = [];
  const paths = [...counts.keys()].sort((a, b) => a.localeCompare(b));
  for (const path of paths) {
    const segments =
      path.length > MAX_TREE_TAG_LEN ? [path] : path.split(TAG_HIERARCHY);
    const node: TagNode = {
      name: segments[segments.length - 1],
      path,
      count: counts.get(path) ?? 0,
      children: [],
    };
    nodes.set(path, node);
    const parentPath = segments.slice(0, -1).join(TAG_HIERARCHY);
    const parent = nodes.get(parentPath);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

export function untaggedCount(entries: readonly ReferenceEntry[]): number {
  return entries.filter((e) => e.tags.length === 0).length;
}

/** Every distinct tag already used, for autocompleting a new one — so "phd/chapter2" and "phd/Chapter2" don't quietly become two tags. */
export function allTags(entries: readonly ReferenceEntry[]): string[] {
  const seen = new Set<string>();
  for (const entry of entries) for (const tag of entry.tags) seen.add(tag);
  return [...seen].sort((a, b) => a.localeCompare(b));
}
