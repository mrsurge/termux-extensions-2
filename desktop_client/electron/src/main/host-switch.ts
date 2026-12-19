export function destinationPath(catalog: unknown, id: string, current: string, relay: string): string | null {
  if (!Array.isArray(catalog)) throw new Error("Invalid framework catalog");
  const entries: unknown[] = catalog;
  if (!id || !entries.some(entry => entry && typeof entry === "object" &&
    "id" in entry && entry.id === id && "running" in entry && entry.running === true)) return null;
  const base = "/app/" + encodeURIComponent(id);
  if (!URL.canParse(current)) return base;
  const url = new URL(current);
  // Never carry the previous host's relay parameters or credentials across.
  return url.origin === relay && url.pathname.startsWith(base + "/") ? url.pathname : base;
}
