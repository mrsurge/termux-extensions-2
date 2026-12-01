export function recoverAndroidKeyboard(
  input: HTMLInputElement | HTMLTextAreaElement,
): boolean {
  if (!input.isConnected || input.disabled || input.readOnly || input.inputMode === 'none') return false;

  // Keep both calls inside the trusted click task; Gecko requires that user
  // activation to reopen the Android keyboard after it was dismissed.
  input.blur();
  input.focus({ preventScroll: true });
  return true;
}

export function createRecoveryButton(doc: Document): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'te2-mobile-special-key te2-mobile-special-key-overlay-trigger te2-android-keyboard-recovery';
  button.title = 'Show keyboard';
  button.setAttribute('aria-label', 'Show keyboard');
  button.tabIndex = -1;
  button.innerHTML = [
    '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"',
    ' fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">',
    '<rect x="3" y="5.5" width="18" height="13" rx="2.2"/>',
    '<path d="M6.5 9h.01M9.7 9h.01M12.9 9h.01M16.1 9h.01M7.9 12.2h.01M11.1 12.2h.01M14.3 12.2h.01M17.5 12.2h.01M7.5 15.4h9"/>',
    '</svg>',
  ].join('');
  return button;
}
