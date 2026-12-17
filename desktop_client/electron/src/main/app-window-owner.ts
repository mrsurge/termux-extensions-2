import type { BrowserWindow } from "electron";

type Owner = {
  id: string;
  window: Pick<BrowserWindow, "isDestroyed" | "isMinimized" | "restore" | "show" | "focus">;
};

export function focusAppOwner(id: string, primary: Owner | null, children: Iterable<Owner>): boolean {
  if (!id) return false;
  const owner = primary?.id === id ? primary : [...children].find(child => child.id === id);
  if (!owner || owner.window.isDestroyed()) return false;
  if (owner.window.isMinimized()) owner.window.restore();
  owner.window.show();
  owner.window.focus();
  return true;
}

export function findAppOwner<C, T extends {
  window: Pick<BrowserWindow, "isDestroyed">;
  view: { webContents: C };
  registries: { secondary: { ownsContents(contents: C): boolean } };
}>(children: Iterable<T>, contents: C): T | undefined {
  for (const child of children) {
    if (!child.window.isDestroyed() && (child.view.webContents === contents ||
        child.registries.secondary.ownsContents(contents))) return child;
  }
  return undefined;
}
