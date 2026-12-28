export interface ViewportEntry {
  readonly path: string;
  readonly directory: boolean;
}

export interface ViewportRow<T extends ViewportEntry> {
  readonly entry: T;
  readonly parent: ViewportRow<T> | null;
  readonly depth: number;
  readonly start: number;
  /** Exclusive end of the expanded subtree. */
  readonly end: number;
}

export class ExplorerViewportModel<T extends ViewportEntry> {
  private readonly root: T;
  private readonly listings = new Map<string, readonly T[]>();
  private readonly expanded = new Set<string>();
  private rows: readonly ViewportRow<T>[] | null = null;
  private indices = new Map<string, number>();

  constructor(root: T) {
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
    type Draft = Omit<ViewportRow<T>, 'end'> & { end: number };
    type Task = { entry: T; parent: Draft | null } | { finish: Draft };
    const tasks: Task[] = [{ entry: this.root, parent: null }];
    const rows: Draft[] = [];
    const indices = new Map<string, number>();
    while (tasks.length) {
      const task = tasks.pop();
      if (task === undefined) break;
      if ('finish' in task) {
        task.finish.end = rows.length;
        continue;
      }
      const { entry, parent } = task;
      if (indices.has(entry.path)) continue;
      const row: Draft = {
        entry, parent, depth: parent === null ? 0 : parent.depth + 1,
        start: rows.length, end: rows.length + 1,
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

  window(top: number, viewportHeight: number, rowHeight: number, overscan: number) {
    const rows = this.project();
    const start = Math.min(rows.length, Math.max(0, Math.floor(top / rowHeight) - overscan));
    const end = Math.max(start, Math.min(rows.length, Math.ceil((top + viewportHeight) / rowHeight) + overscan));
    return {
      rows: rows.slice(start, end),
      before: start * rowHeight,
      after: (rows.length - end) * rowHeight,
    };
  }

  sticky(top: number, rowHeight: number) {
    const rows = this.project();
    const scopes: ViewportRow<T>[] = [];
    let row: ViewportRow<T> | null | undefined = rows[Math.floor(top / rowHeight)];
    while (row != null) {
      if (row.entry.directory && row.start * rowHeight < top) scopes.push(row);
      row = row.parent;
    }
    scopes.reverse();
    let nearestEnd = Infinity;
    return scopes.map((scope, slot) => {
      nearestEnd = Math.min(nearestEnd, scope.end);
      return {
        scope,
        y: Math.min(slot * rowHeight, nearestEnd * rowHeight - top - (scopes.length - slot) * rowHeight),
      };
    });
  }
}
