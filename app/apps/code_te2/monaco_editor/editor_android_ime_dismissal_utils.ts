import { isMobileUserAgent } from '../src/mobile-input/mobile-user-agent.ts';
import { recoverAndroidKeyboard } from './editor_android_keyboard_recovery_utils.ts';

export const ANDROID_IME_DISMISSED_EVENT = 'te2:android-ime-dismissed';
const paletteInput = '.quick-input-widget input';
type KeyboardHostWindow = Window & { electromux?: { virtualKeyboard?: { subscribe(): () => void } } };

interface WorkspaceGuard {
  apply: Set<() => void>;
  active: boolean;
  keyboardVisible: boolean;
  reopening: boolean;
}
const workspaces = new WeakMap<Document, WorkspaceGuard>();
function setGuard(doc: Document, state: WorkspaceGuard, active: boolean): void {
  if (state.active === active) return;
  state.active = active;
  doc.documentElement.toggleAttribute('data-te2-ime-guarded', active);
  for (const apply of state.apply) apply();
}
export function reopenMobileEditorKeyboard(host: HTMLElement): void {
  const doc = host.ownerDocument, state = workspaces.get(doc);
  if (!state?.active) return;
  const selector = 'textarea.inputarea[data-te2-ime-guard]:not([readonly]):not([disabled])';
  const palette = doc.activeElement;
  const input = (palette instanceof (doc.defaultView ?? window).HTMLInputElement && palette.matches(paletteInput) ? palette : null)
    ?? host.querySelector<HTMLTextAreaElement>('.modified-in-monaco-diff-editor ' + selector)
    ?? host.querySelector<HTMLTextAreaElement>(selector);
  if (!input) return;
  setGuard(doc,state,false);
  state.reopening = true;
  try { recoverAndroidKeyboard(input); } finally { state.reopening = false; }
}

export function bindAndroidImeDismissal(host: HTMLElement, win: KeyboardHostWindow = window): {dispose(): void} | null {
  if (!isMobileUserAgent(win.navigator)) return null;
  const doc = host.ownerDocument;
  const state = workspaces.get(doc) ?? {active:false, keyboardVisible:false, reopening:false, apply:new Set<() => void>()};
  workspaces.set(doc,state);
  const current = (): HTMLInputElement | HTMLTextAreaElement | null => {
    const input = doc.activeElement;
    if (input instanceof (doc.defaultView ?? window).HTMLInputElement && input.matches(paletteInput)) return input;
    return input instanceof (doc.defaultView ?? window).HTMLTextAreaElement &&
      input.matches('textarea.inputarea') && input.closest('[data-te2-working-editor-host]') === host ? input : null;
  };
  const saved = new Map<HTMLInputElement | HTMLTextAreaElement,string | null>();
  const observer = new (doc.defaultView ?? window).MutationObserver(records => {
    if (records.some(r => [...r.addedNodes,...r.removedNodes].some(n =>
      n.nodeType===1 && ((n as Element).matches('textarea.inputarea, .quick-input-widget, ' + paletteInput) || (n as Element).querySelector('textarea.inputarea, ' + paletteInput))))) apply();
  });
  function restore(input: HTMLInputElement | HTMLTextAreaElement, original: string | null): void {
    delete input.dataset.te2ImeGuard;
    if (input.inputMode==='none' && !input.readOnly) {
      if (original===null) input.removeAttribute('inputmode'); else input.setAttribute('inputmode',original);
    }
    saved.delete(input);
  }
  function apply(): void {
    for (const [input,original] of saved) if (!state.active || !input.isConnected) restore(input,original);
    if (!state.active) {observer.disconnect();return;}
    for (const input of [...host.querySelectorAll<HTMLTextAreaElement>('textarea.inputarea'), ...doc.querySelectorAll<HTMLInputElement>(paletteInput)]) {
      if (saved.has(input) || input.disabled || input.readOnly || input.inputMode==='none'
        || (input.matches('textarea') && input.closest('[data-te2-working-editor-host]')!==host)) continue;
      saved.set(input,input.getAttribute('inputmode'));
      input.dataset.te2ImeGuard='true';
      input.inputMode='none';
    }
    observer.observe(doc.body,{childList:true,subtree:true});
  }
  state.apply.add(apply);
  if (state.active) apply();
  let nativeInput: HTMLTextAreaElement | HTMLInputElement | null = null;
  function arm(): void {
    const input=current();
    if (input && !input.readOnly && !input.disabled && input.inputMode!=='none') setGuard(doc,state,true);
  }
  function clear(): void {setGuard(doc,state,false);}
  let pendingHold: {editor: Element; keyboardOpen: boolean} | null = null;
  const elementType = (doc.defaultView ?? window).Element;
  function touchDown(event: PointerEvent): void {
    pendingHold = null;
    if (event.pointerType !== 'touch' || !event.isPrimary || !(event.target instanceof elementType)) return;
    const editor = event.target.closest('.view-lines')?.closest('.monaco-editor');
    if (!editor || editor.closest('[data-te2-working-editor-host]') !== host) return;
    pendingHold = {editor, keyboardOpen:state.keyboardVisible && !state.active};
    // Suppress compatibility mouse focus on the painted text. Do not cancel
    // touchstart/touchmove: native panning and Monaco's tap recognizer own those.
    if (event.cancelable) event.preventDefault();
  }
  function forgetHold(): void { pendingHold = null; }
  function wordHold(event: Event): void {
    const hold = pendingHold;
    forgetHold();
    if (!hold || !(event.target instanceof elementType) || event.target.closest('.monaco-editor') !== hold.editor) return;
    const input = hold.editor.querySelector<HTMLTextAreaElement>('textarea.inputarea');
    if (!input || input.disabled || input.readOnly) return;
    if (!hold.keyboardOpen) setGuard(doc,state,true);
    if (doc.activeElement !== input) input.focus({preventScroll:true});
  }
  host.addEventListener('pointerdown',touchDown,true);
  host.addEventListener('pointerup',forgetHold,true);
  host.addEventListener('pointercancel',forgetHold,true);
  host.addEventListener('-monaco-gesturehold',wordHold,true);
  function departed(event: FocusEvent): void {if(event.target===nativeInput) nativeInput=null;}
  function outside(event: Event): void {
    const el=event.target;
    if (!(el instanceof (doc.defaultView ?? window).Element)) return;
    if (el.closest('.quick-input-widget')) {
      if (event.type === 'focusin' && el.matches(paletteInput) && !state.keyboardVisible && !state.reopening) arm();
      if (state.active) apply();
      return;
    }
    if (!state.active) return;
    if (el instanceof (doc.defaultView ?? window).HTMLTextAreaElement && el.matches('.inputarea') && host.contains(el) && !saved.has(el)) apply();
    if (!el.closest('[data-te2-working-editor-host], [data-editor-area], .te2-mobile-editor-overlay, .te2-mobile-special-key-panel, .te2-mobile-second-window-trigger, .te2-secondary-editor-collapse')
      || el.matches('input,textarea:not(.inputarea),[contenteditable=true]:not(.inputarea)')) clear();
  }
  doc.addEventListener('pointerdown',outside,true);
  doc.addEventListener('focusin',outside,true);
  doc.addEventListener('focusout',departed,true);
  win.addEventListener('blur',clear);

  // Legacy Cefrium publishes dismissal only; the focused textarea identifies its owner.
  const cefrium = host.dataset.te2NativeRenderer === 'cefrium' || new URLSearchParams(win.location.search).get('te2_renderer') === 'cefrium';
  let unsubscribe: (() => void) | undefined;
  const nativeOpened = () => {
    state.keyboardVisible = true;
    const input = current();
    nativeInput = input === doc.activeElement ? input : null;
  };
  const nativeDismissed = () => {
    state.keyboardVisible = false;
    if (!unsubscribe || (nativeInput && nativeInput === doc.activeElement)) arm();
    nativeInput = null;
  };
  win.addEventListener('te2:android-ime-opened',nativeOpened);
  win.addEventListener(ANDROID_IME_DISMISSED_EVENT,nativeDismissed);
  try { unsubscribe = win.electromux?.virtualKeyboard?.subscribe(); } catch { /* use viewport */ }
  let detachViewport = () => {};
  if (!unsubscribe) {
    let top: Window | null = null, vp: VisualViewport | null = null;
    try { top = win.top; vp = top?.visualViewport ?? null; } catch { /* No reliable outer viewport. */ }
    if (vp && top) {
      const viewport = vp, outer = top;
      let width = viewport.width, scale = viewport.scale, base = viewport.height;
      let shownFor: HTMLTextAreaElement | HTMLInputElement | null = null;
      const reset = () => { width=viewport.width; scale=viewport.scale; base=viewport.height; shownFor=null; };
      const update = () => {
        if (Math.abs(width-viewport.width)>24 || Math.abs(scale-viewport.scale)>.025) { reset(); return; }
        const input = current(), shrink = base-viewport.height;
        if (shrink>200) {
          state.keyboardVisible=true;
          if (input && doc.activeElement === input) shownFor=input;
        }
        if (shrink<90) {
          state.keyboardVisible=false;
          if (!cefrium && shownFor && shownFor===input && doc.activeElement===input) arm();
          shownFor=null;
        }
        base=Math.max(base,viewport.height);
      };
      const forget = (event: FocusEvent) => { if(event.target===shownFor) shownFor=null; };
      doc.addEventListener('focusout',forget,true);
      viewport.addEventListener('resize',update);
      outer.addEventListener('orientationchange',reset);
      detachViewport=()=>{
        doc.removeEventListener('focusout',forget,true);
        viewport.removeEventListener('resize',update);
        outer.removeEventListener('orientationchange',reset);
      };
    }
  }
  return {dispose(){
    host.removeEventListener('pointerdown',touchDown,true);
    host.removeEventListener('pointerup',forgetHold,true);
    host.removeEventListener('pointercancel',forgetHold,true);
    host.removeEventListener('-monaco-gesturehold',wordHold,true);
    state.apply.delete(apply);
    observer.disconnect();
    for (const [input,original] of saved) restore(input,original);
    if (!state.apply.size) {clear(); workspaces.delete(doc);}
    detachViewport(); unsubscribe?.();
    win.removeEventListener('te2:android-ime-opened',nativeOpened);
    win.removeEventListener(ANDROID_IME_DISMISSED_EVENT,nativeDismissed);
    win.removeEventListener('blur',clear);
    doc.removeEventListener('focusout',departed,true);
    doc.removeEventListener('pointerdown',outside,true);
    doc.removeEventListener('focusin',outside,true);
  }};
}
