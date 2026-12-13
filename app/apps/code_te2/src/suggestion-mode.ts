export function suggestionPreferences(client: string, role = 'primary') {
  const key = 'code_te2:suggestions:' + client + ':';
  const mode = key + (role === 'secondary' ? 'secondary' : 'primary');
  function remember() {
    try { return window.localStorage.getItem(key + 'remember') !== 'off'; }
    catch { return false; }
  }
  return {
    remember,
    setRemember(enabled: boolean) {
      if (!enabled) {
        window.localStorage.removeItem(key + 'primary');
        window.localStorage.removeItem(key + 'secondary');
      }
      window.localStorage.setItem(key + 'remember', enabled ? 'on' : 'off');
    },
    wantsCopilot() {
      try { return remember() && window.localStorage.getItem(mode) === 'copilot'; }
      catch { return false; }
    },
    save(active: boolean) {
      try {
        if (active && remember()) window.localStorage.setItem(mode, 'copilot');
        else window.localStorage.removeItem(mode);
      } catch { /* Storage restrictions must not prevent a manual switch. */ }
    },
  };
}

// Ephemeral display state only. Commands still use the host's editor RPC.
export const accountLabels = {
  unknown: 'GitHub Copilot Account…',
  checking: 'Checking GitHub Copilot…',
  missing: 'Install GitHub Copilot…',
  'signed-out': 'Sign In to GitHub Copilot…',
  authorized: 'Sign Out of GitHub Copilot…',
  unavailable: 'GitHub Copilot Unavailable — Retry',
};
export type CopilotAccount = keyof typeof accountLabels;

function channel(client: string) {
  return new BroadcastChannel('te2:suggestion-mode:' + client);
}

export function suggestionIndicator(client: string, role = 'primary') {
  const bus = channel(client);
  const area = role === 'secondary' ? 'secondary' : 'primary';
  let enabled = false;
  let account: CopilotAccount = 'unknown';
  const publish = () => bus.postMessage({ area, enabled, account });
  bus.onmessage = (event: MessageEvent<unknown>) => {
    if (event.data === 'snapshot') publish();
  };
  publish();
  return {
    update(active: boolean) { enabled = active; publish(); },
    account(value: CopilotAccount) { account = value; publish(); },
    dispose() { enabled = false; account = 'unknown'; publish(); bus.close(); },
  };
}

export function watchSuggestionMode(client: string, root: HTMLElement, render: (enabled: boolean, account: CopilotAccount) => void) {
  const bus = channel(client);
  const modes = { primary: false, secondary: false };
  const accounts: Record<keyof typeof modes, CopilotAccount> = { primary: 'unknown', secondary: 'unknown' };
  const refresh = () => {
    const area = root.dataset.te2MobileEditorOwner ?? root.dataset.te2ActiveArea;
    const owner = area === 'secondary' ? 'secondary' : 'primary';
    render(modes[owner], accounts[owner]);
  };
  bus.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (!data || typeof data !== 'object' || !('area' in data) || !('enabled' in data) ||
        (data.area !== 'primary' && data.area !== 'secondary') || typeof data.enabled !== 'boolean') return;
    modes[data.area] = data.enabled;
    const status = 'account' in data ? data.account : null;
    accounts[data.area] = status === 'authorized' || status === 'signed-out' || status === 'missing' ||
      status === 'checking' || status === 'unavailable' ? status : 'unknown';
    refresh();
  };
  const observer = new MutationObserver(refresh);
  observer.observe(root, { attributeFilter: ['data-te2-mobile-editor-owner', 'data-te2-active-area'] });
  refresh();
  bus.postMessage('snapshot');
  return () => { observer.disconnect(); bus.close(); };
}
