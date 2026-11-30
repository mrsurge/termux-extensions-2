/** Serialize native placement, retaining the latest intent during IPC or URL resolution. */
export function createPlacementQueue() {
  let next: (() => Promise<boolean>) | null = null;
  let draining: Promise<boolean> | null = null;
  async function drain(): Promise<boolean> {
    await Promise.resolve(); // Coalesce synchronous calls and install draining first.
    try {
      let result = false;
      while (next) {
        const place = next;
        next = null;
        try {
          result = await place();
        } catch (error: unknown) {
          if (!next) throw error;
        }
      }
      return result;
    } finally {
      draining = null;
    }
  }
  return {
    get pending() { return draining !== null; },
    submit(place: () => Promise<boolean>): Promise<boolean> {
      next = place;
      return draining ??= drain();
    },
  };
}
