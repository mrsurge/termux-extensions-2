const key = 'code_te2:draft-insertion-style';
const changed = 'code-te2:draft-insertion-style-changed';
export type DraftInsertionStyle = 'line' | 'highlight' | 'both' | 'neither';
export function readStyle(value: unknown): DraftInsertionStyle {
  return value === 'highlight' || value === 'both' || value === 'neither' ? value : 'line';
}
export function draftInsertionStyle(): DraftInsertionStyle {
  try { return readStyle(window.localStorage.getItem(key)); } catch { return 'line'; }
}
export function setDraftInsertionStyle(value: string): void {
  window.localStorage.setItem(key, readStyle(value));
  window.dispatchEvent(new Event(changed));
}
export function bindDraftInsertionStyle(host: HTMLElement, signal: AbortSignal): void {
  const refresh = () => { host.dataset.draftInsertionStyle = draftInsertionStyle(); };
  refresh();
  window.addEventListener(changed, refresh, {signal});
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) refresh();
  }, {signal});
}
