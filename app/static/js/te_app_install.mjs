export function bindAppInstall({ pick, install, refresh, toast }) {
  const choose = document.getElementById('install-app');
  const row = document.getElementById('install-stage');
  const label = row.querySelector('span');
  const confirm = row.querySelector('button');
  const cancel = row.querySelector('[data-cancel]');
  let staged = null;
  cancel.addEventListener('click', () => {
    staged = null;
    label.textContent = label.title = '';
    row.hidden = true;
    choose.focus();
  });
  function busy(value) {
    choose.disabled = confirm.disabled = cancel.disabled = value;
  }
  choose.addEventListener('click', async () => {
    if (choose.disabled) return;
    busy(true);
    try {
      const next = await pick();
      if (!next) return;
      const { path, info, origin } = next;
      if (!info?.id || !info.sha256) throw new Error('Invalid app preview');
      label.textContent = [path.split('/').pop(), info.name, info.id, info.version, origin].filter(Boolean).join(' · ');
      label.title = path;
      staged = next;
      row.hidden = false;
    } catch (error) {
      if (error.message !== 'cancelled') toast(error.message || 'Could not check the ZIP');
    } finally { busy(false); }
  });
  confirm.addEventListener('click', async () => {
    if (!staged || confirm.disabled) return;
    busy(true);
    try {
      const result = await install(staged);
      staged = null;
      row.hidden = true;
      toast(result.refresh_error ? 'Installed, but refresh failed: ' + result.refresh_error : 'Installed ' + result.name);
      if (!result.refresh_error) await refresh();
    } catch (error) {
      toast(error.message || 'Could not install the app');
    } finally { busy(false); }
  });
}

export function addAppActions({app, host, icon, menu, close, refresh, origin}) {
  function action(label, run) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'app-card-menu-close';
    button.setAttribute('role', 'menuitem');
    button.textContent = label;
    button.addEventListener('click', async event => {
      event.stopPropagation();
      button.disabled = true;
      try { await run(button); }
      catch (error) { host.toast(error.message); }
      finally { button.disabled = false; }
    });
    menu.append(button);
    return button;
  }
  action('Open in new window', () => {
    close();
    return host.openNewWindow(app.id, origin);
  });
  if (app.source_kind !== 'user_local') return;
  const badge = document.createElement('span');
  badge.className = 'installed-badge';
  badge.title = 'Installed on this host';
  badge.innerHTML = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 11l3-7h10l3 7"/><rect x="2" y="10" width="16" height="6" rx="2"/><path d="M5 13h2m2 0h1"/></svg>';
  icon.append(badge);
  let armed = false;
  const remove = action('Uninstall…', async button => {
    if (app.running) { host.toast('Close the app before uninstalling.'); return; }
    if (!armed) {
      armed = true;
      button.textContent = 'Confirm uninstall';
      return;
    }
    const result = await host.uninstallApp(app.id, origin);
    close();
    host.toast('Moved to ' + result.recovery_path);
    await refresh();
  });
  menu.addEventListener('reset-actions', () => {
    armed = false;
    remove.textContent = 'Uninstall…';
  });
}
