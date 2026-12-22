export interface TerminalWebglAddon {
  dispose(): void;
  onContextLoss(listener: () => void): { dispose(): void };
}
type Constructor = new () => TerminalWebglAddon;
declare global {
  interface Window { WebglAddon?: { WebglAddon: Constructor } }
}
let loading: Promise<Constructor> | undefined;

/** One script per frontend document, but one GPU renderer per xterm. */
export async function loadTerminalWebgl(): Promise<Constructor | null> {
  // xterm opens with a working DOM renderer. Skip the optional addon when
  // the platform has no WebGL2 API, without allocating a second GPU context.
  if (typeof window.WebGL2RenderingContext === 'undefined') return null;
  try {
    return await loadAddonScript();
  } catch (error: unknown) {
    console.warn('Using xterm DOM rendering after WebGL addon load failure', error);
    return null;
  }
}

function loadAddonScript(): Promise<Constructor> {
  if (window.WebglAddon?.WebglAddon) return Promise.resolve(window.WebglAddon.WebglAddon);
  return loading ??= new Promise<Constructor>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/static/vendor/xterm/xterm-addon-webgl.js';
    script.onload = () => {
      const ctor = window.WebglAddon?.WebglAddon;
      if (ctor) resolve(ctor); else reject(new Error('Missing xterm WebGL renderer'));
    };
    script.onerror = () => { script.remove(); reject(new Error('Could not load xterm WebGL renderer')); };
    document.head.append(script);
  }).catch((error: unknown) => { loading = undefined; throw error; });
}

/** Call after open(). Dispose this binding before disposing the terminal. */
export function attachTerminalWebgl(term: {loadAddon(addon: TerminalWebglAddon): void},
  Webgl: Constructor | null, onLoss: () => void): {dispose(): void} {
  const dom = { dispose() {} };
  if (!Webgl) return dom;
  // A browser can expose WebGL2 but refuse a context for this terminal.
  let addon: TerminalWebglAddon | undefined;
  try {
    addon = new Webgl();
    term.loadAddon(addon);
  } catch (error: unknown) {
    addon?.dispose();
    console.warn('Using xterm DOM rendering after WebGL activation failure', error);
    return dom;
  }
  const listener = addon.onContextLoss(onLoss);
  return {dispose() { listener.dispose(); addon.dispose(); }};
}
