import { recordValue } from '../src/rpc/value-types.ts';
import { generateUuid } from '../main_page/frontend/uuid.ts';

type AuthCall = (method: string, params: Record<string, unknown>, opts: { timeoutMs: number }) => Promise<unknown>;

type Result = 'installed' | 'authorized' | 'signed-out' | 'cancelled';

export function showCopilotAuthModal(doc: Document, mode: 'install' | 'sign-in' | 'sign-out', call: AuthCall,
  complete: (result: Result) => void, install?: () => Promise<unknown>): () => void {
  const signOut = mode === 'sign-out';
  const modal = doc.createElement('div');
  modal.className = 'fe-modal show';
  modal.dataset.teDialogSurface = 'code-te2.copilot-' + generateUuid();
  modal.setAttribute('aria-hidden', 'false');
  modal.innerHTML = `<div class="fe-modal-card" role="dialog" aria-label="GitHub Copilot" style="max-width:480px">
    <div class="fe-modal-header"><strong>GitHub Copilot</strong></div>
    <div class="fe-modal-body declarative-modal-body">
      <div role="status" aria-live="polite"></div>
      <div hidden data-device>
        <p><a href="https://github.com/login/device" target="_blank" rel="noopener noreferrer" style="color:var(--primary,#5b8dff)">github.com/login/device</a></p>
        <code style="font-size:1.35em;user-select:all"></code>
        <button class="fe-btn" data-copy>Copy code</button>
      </div>
    </div>
    <div class="declarative-modal-footer">
      <button class="fe-btn" data-te-dialog-close>Cancel</button>
      <button class="fe-btn" data-confirm></button>
    </div>
  </div>`;
  const status = modal.querySelector<HTMLElement>('[role=status]')!;
  const device = modal.querySelector<HTMLElement>('[data-device]')!;
  const code = modal.querySelector('code')!;
  const copy = modal.querySelector<HTMLButtonElement>('[data-copy]')!;
  const confirm = modal.querySelector<HTMLButtonElement>('[data-confirm]')!;
  const cancel = modal.querySelector<HTMLButtonElement>('[data-te-dialog-close]')!;
  status.textContent = mode === 'install'
    ? 'The Copilot Language Server is missing from TE2’s private runtime. Install it with npm on this server? Your global packages will not change.'
    : signOut
    ? 'Sign out of GitHub Copilot on this server? This may affect other windows using the same account.'
    : 'Sign in to enable Copilot suggestions. Regular suggestions stay on while you sign in.';
  confirm.textContent = mode === 'install' ? 'Install' : signOut ? 'Sign out' : 'Sign in';
  let closed = false;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let failed = false;
  function finish(result: Result): void {
    if (closed) return;
    closed = true;
    clearTimeout(expiry);
    code.textContent = '';
    modal.setAttribute('aria-hidden', 'true');
    modal.classList.remove('show');
    queueMicrotask(() => modal.remove());
    complete(result);
  }
  function fail(expired = false): void {
    if (closed || failed) return;
    failed = true;
    clearTimeout(expiry);
    code.textContent = '';
    device.hidden = true;
    cancel.textContent = 'Close';
    status.textContent = expired ? 'The code expired. Toggle Copilot again to get a new code.'
      : signOut ? 'Could not confirm sign-out. Check your Copilot account and try again.'
        : 'Sign-in was not completed. Regular suggestions are still on.';
    void call('copilot.disable', {}, { timeoutMs: 2000 }).catch(() => {});
  }
  const dismiss = () => finish('cancelled');
  cancel.addEventListener('click', dismiss);
  modal.addEventListener('te-dialog-surface-closed', dismiss);
  modal.addEventListener('keydown', event => { if (event.key === 'Escape') dismiss(); });
  copy.addEventListener('click', async () => {
    try {
      await copy.ownerDocument.defaultView!.navigator.clipboard.writeText(code.textContent ?? '');
      copy.textContent = 'Copied';
    } catch { copy.textContent = 'Select code to copy'; }
  });
  confirm.addEventListener('click', async () => {
    if (closed || confirm.disabled) return;
    confirm.disabled = true;
    confirm.hidden = true;
    if (mode === 'install') {
      cancel.textContent = 'Close';
      status.textContent = 'Installing and verifying Copilot… Closing this dialog won’t stop installation.';
      try {
        const reply = recordValue(await install?.());
        if (closed) return;
        if (reply.status === 'installed') { finish('installed'); return; }
        status.textContent = typeof reply.message === 'string' ? reply.message : 'Copilot installation failed.';
      } catch {
        if (closed) return;
        status.textContent = 'Could not confirm installation. Check the server connection and try again.';
      }
      confirm.textContent = 'Retry';
      confirm.disabled = false;
      confirm.hidden = false;
      return;
    }
    status.textContent = signOut ? 'Signing out…' : 'Requesting a device code…';
    try {
      const reply = recordValue(await call(signOut ? 'copilot.signOut' : 'copilot.signIn', {}, { timeoutMs: 26000 }));
      if (closed) return;
      if (signOut) {
        if (reply.status === 'signed-out') finish('signed-out');
        else fail();
        return;
      }
      if (reply.status === 'authorized') { finish('authorized'); return; }
      if (reply.status !== 'pending' || typeof reply.userCode !== 'string' ||
          reply.verificationUri !== 'https://github.com/login/device' ||
          typeof reply.expiresIn !== 'number' || !Number.isSafeInteger(reply.expiresIn) ||
          reply.expiresIn < 1 || reply.expiresIn > 1800) { fail(); return; }
      code.textContent = reply.userCode;
      device.hidden = false;
      status.textContent = 'Open GitHub and enter this code. Waiting for authorization…';
      expiry = setTimeout(() => fail(true), reply.expiresIn * 1000);
      const result = recordValue(await call('copilot.signInConfirm', {}, { timeoutMs: (reply.expiresIn + 22) * 1000 }));
      if (closed || failed) return;
      if (result.status === 'authorized') finish('authorized');
      else fail(result.status === 'expired');
    } catch { fail(); }
  });
  doc.body.appendChild(modal);
  return dismiss;
}
