export interface ViewportEntry {
  readonly path: string;
  readonly directory: boolean;
}

export function revealScrollTop(
  rowTop: number, rowHeight: number, scrollTop: number, viewportHeight: number, stickyInset: number,
): number {
  if (rowTop >= scrollTop + stickyInset && rowTop + rowHeight <= scrollTop + viewportHeight) {
    return scrollTop;
  }
  const visibleSpace = Math.max(0, viewportHeight - stickyInset - rowHeight);
  return Math.max(0, rowTop - stickyInset - visibleSpace / 2);
}

export interface ViewportRow<T extends ViewportEntry> {
  readonly entry: T;
  readonly parent: ViewportRow<T> | null;
  readonly depth: number;
  readonly start: number;
  /** Exclusive end of the expanded subtree. */
  readonly end: number;
  readonly gapsBefore: number;
  readonly gapsThroughEnd: number;
}

export class ExplorerViewportModel<T extends ViewportEntry> {
  private readonly root: T;
  private readonly listings = new Map<string, readonly T[]>();
  private readonly expanded = new Set<string>();
  private rows: readonly ViewportRow<T>[] | null = null;
  private indices = new Map<string, number>();

  private readonly directoryGap: number;

  constructor(root: T, directoryGap = 0) {
    this.directoryGap = directoryGap;
    this.root = root;
    this.expanded.add(root.path);
  }

  setListing(path: string, entries: readonly T[]): void {
    this.listings.set(path, [...entries]);
    this.rows = null;
  }

  setExpanded(path: string, open: boolean): void {
    if (this.expanded.has(path) === open) return;
    if (open) this.expanded.add(path);
    else this.expanded.delete(path);
    this.rows = null;
  }

  syncExpanded(paths: ReadonlySet<string>): void {
    for (const path of this.expanded) {
      if (path !== this.root.path && !paths.has(path)) this.setExpanded(path, false);
    }
    for (const path of paths) this.setExpanded(path, true);
  }

  project(): readonly ViewportRow<T>[] {
    if (this.rows !== null) return this.rows;
    type Draft = Omit<ViewportRow<T>, 'end' | 'gapsThroughEnd'> & { end: number; gapsThroughEnd: number };
    type Task = { entry: T; parent: Draft | null } | { finish: Draft };
    const tasks: Task[] = [{ entry: this.root, parent: null }];
    const rows: Draft[] = [];
    const indices = new Map<string, number>();
    let closed = 0;
    while (tasks.length) {
      const task = tasks.pop();
      if (task === undefined) break;
      if ('finish' in task) {
        task.finish.end = rows.length;
        if (task.finish.parent && rows.length > task.finish.start + 1) closed++;
        task.finish.gapsThroughEnd = closed;
        continue;
      }
      const { entry, parent } = task;
      if (indices.has(entry.path)) continue;
      const row: Draft = {
        entry, parent, depth: parent === null ? 0 : parent.depth + 1,
        start: rows.length, end: rows.length + 1,
        gapsBefore: closed, gapsThroughEnd: closed,
      };
      indices.set(entry.path, row.start);
      rows.push(row);
      if (!entry.directory || !this.expanded.has(entry.path)) continue;
      tasks.push({ finish: row });
      const children = this.listings.get(entry.path) ?? [];
      for (let i = children.length - 1; i >= 0; i--) {
        tasks.push({ entry: children[i], parent: row });
      }
    }
    this.indices = indices;
    this.rows = rows;
    return rows;
  }

  indexOf(path: string): number | undefined {
    this.project();
    return this.indices.get(path);
  }

  rowTop(row: ViewportRow<T>, rowHeight: number): number {
    return row.start * rowHeight + row.gapsBefore * this.directoryGap;
  }

  subtreeEnd(row: ViewportRow<T>, rowHeight: number): number {
    return row.end * rowHeight + row.gapsThroughEnd * this.directoryGap;
  }

  extent(rowHeight: number): number {
    return this.subtreeEnd(this.project()[0], rowHeight);
  }

  private firstAtOrAfter(top: number, rowHeight: number): number {
    const rows = this.project();
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.rowTop(rows[mid], rowHeight) < top) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  window(top: number, viewportHeight: number, rowHeight: number, overscan: number) {
    const rows = this.project();
    const first = this.firstAtOrAfter(top, rowHeight);
    const index = first < rows.length && this.rowTop(rows[first], rowHeight) === top ? first : first - 1;
    const start = Math.max(0, index - overscan);
    const end = Math.max(start, Math.min(rows.length,
      this.firstAtOrAfter(top + viewportHeight, rowHeight) + overscan));
    const extent = this.extent(rowHeight);
    return {
      rows: rows.slice(start, end),
      before: this.rowTop(rows[start], rowHeight),
      after: end === rows.length ? 0 : extent - this.rowTop(rows[end], rowHeight),
    };
  }

  sticky(top: number, rowHeight: number) {
    const rows = this.project();
    const scopes: ViewportRow<T>[] = [];
    const first = this.firstAtOrAfter(top, rowHeight);
    let row: ViewportRow<T> | null | undefined =
      first < rows.length && this.rowTop(rows[first], rowHeight) === top
        ? rows[first] : rows[first - 1];
    while (row != null) {
      if (row.entry.directory && this.rowTop(row, rowHeight) < top && this.subtreeEnd(row, rowHeight) > top) scopes.push(row);
      row = row.parent;
    }
    scopes.reverse();
    let nearestEnd = Infinity;
    return scopes.map((scope, slot) => {
      nearestEnd = Math.min(nearestEnd, this.subtreeEnd(scope, rowHeight));
      return {
        scope,
        y: Math.min(slot * rowHeight, nearestEnd - top - (scopes.length - slot) * rowHeight),
      };
    });
  }
}

// Directory listings describe structure. Newer decoration snapshots must also
// reach rows that did not exist in the DOM when the notification arrived.
import type { ExplorerTreeEntry } from './types.ts';
import { recordValue, isUnknownArray } from '../../rpc/value-types.ts';

function gitDecoration(value: unknown) {
  const { gitStatus, gitFlags } = recordValue(value);
  return {
    gitStatus: typeof gitStatus === 'string' ? gitStatus : '',
    gitFlags: isUnknownArray(gitFlags) ? gitFlags.filter((flag): flag is string => typeof flag === 'string' && !!flag) : [],
  };
}

export class ViewportDecorations {
  private project: string | null = null;
  private drafts?: Set<string>;
  private git?: { nodes: Record<string, unknown>; actual: Record<string, unknown> };

  selectProject(project: string | null): void {
    if (this.project === project) return;
    this.project = project;
    this.drafts = undefined;
    this.git = undefined;
  }

  replace(kind: 'draft' | 'git', payload: unknown): void {
    const data = recordValue(payload);
    if (kind === 'git') {
      const nodes = recordValue(data.nodes);
      this.git = { nodes, actual: recordValue(data.actualNodes ?? nodes) };
      return;
    }
    const paths = new Set<string>();
    for (const [path, info] of Object.entries(recordValue(data.drafts))) {
      if (recordValue(info).hasDraft !== true) continue;
      paths.add('.');
      for (let part = path; part && !paths.has(part);) {
        paths.add(part);
        const slash = part.lastIndexOf('/');
        if (slash < 0) break;
        part = part.slice(0, slash);
      }
    }
    this.drafts = paths;
  }

  projectRow(path: string, entry: ExplorerTreeEntry): ExplorerTreeEntry {
    if (!this.git && !this.drafts) return entry;
    const row = { ...entry };
    if (this.drafts) row.hasDraft = this.drafts.has(path);
    if (this.git) {
      const actual = gitDecoration(this.git.actual[path]);
      Object.assign(row, gitDecoration(this.git.nodes[path]), {
        actualGitStatus: actual.gitStatus, actualGitFlags: actual.gitFlags,
      });
    }
    return row;
  }
}
