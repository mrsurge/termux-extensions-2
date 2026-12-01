import { runEditCommand } from './editor_command_utils.ts';
import { createRecoveryButton } from './editor_android_keyboard_recovery_utils.ts';
import { reopenMobileEditorKeyboard } from './editor_android_ime_dismissal_utils.ts';
import {
  TERMINAL_SPECIAL_KEY_FOCUS_EVENT,
  dispatchSyntheticEditorKey,
  requestTerminalSpecialKey,
  type SyntheticEditorKey,
  type SyntheticKeyModifiers,
} from '../src/mobile-input/terminal-special-key-bridge.ts';
import {
  MOBILE_EDITOR_MODIFIER_STATE_EVENT,
  MOBILE_EDITOR_MODIFIERS_CONSUMED_EVENT,
  MOBILE_EDITOR_OWNER_EVENT,
  MOBILE_EDITOR_PANEL_STATE_EVENT,
  MOBILE_EDITOR_PANEL_TOGGLE_EVENT,
  MOBILE_EDITOR_SPECIAL_KEY_REQUEST_EVENT,
  currentMobileEditorModifiers,
  currentMobileEditorOwner,
  currentMobileEditorPanelState,
  bindMobileEditorFocusCapture,
  markMobileEditorPanelToggleHandled,
  markMobileEditorSpecialKeyHandled,
  publishMobileEditorFocus,
  publishMobileEditorModifierState,
  publishMobileEditorModifiersConsumed,
  publishMobileEditorPanelState,
  requestMobileEditorPanelToggle,
  requestMobileEditorSpecialKey,
  type MobileEditorModifierState,
  type MobileEditorPanelToggleDetail,
  type MobileEditorRole,
  type MobileEditorSpecialKeyRequestDetail,
} from '../src/mobile-input/editor-special-key-bridge.ts';
import { bindPointerHoldRepeat } from '../src/mobile-input/pointer-hold-repeat.ts';
import { bindExtraKeyHaptics } from '../src/mobile-input/extra-key-haptics.ts';
import { bindQuickInputKeys, focusedQuickInput, dispatchQuickInputKey, quickInputAction } from './editor_quick_input_keys.ts';

const CTRL_STATE_EVENT = 'android-terminalapp-ctrl-state';
const OPEN_TOUCH_MENU_EVENT = 'monaco-touch-selection:open-menu';
const CTRL_DOUBLE_TAP_MS = 350;

import { isMobileUserAgent } from '../src/mobile-input/mobile-user-agent.ts';
export { isMobileUserAgent };

interface MobileSpecialKeyEditorAction {
  run?(): unknown;
}

interface MobileSpecialKeyEditor {
  focus?(): void;
  getDomNode?(): HTMLElement | null;
  getAction?(id: string): MobileSpecialKeyEditorAction | null;
  trigger?(source: string, commandId: string, payload: unknown): void;
}

export type MobileEditorKey = SyntheticEditorKey;
type CtrlMode = 'off' | 'armed' | 'locked';

interface ModifierState {
  readonly ctrl: boolean;
  ctrlMode: CtrlMode;
  alt: boolean;
  shift: boolean;
  shiftArmed: boolean;
  setShiftArmed(active: boolean): void;
  setCtrlMode(mode: CtrlMode, publish?: boolean): void;
  setAlt(active: boolean): void;
  setShift(active: boolean): void;
  consumeOneShot(): void;
}

type MobileSpecialKeysWindow = Window & {
  __androidTerminalCtrlDesired?: boolean;
  __androidTerminalSetCtrl?: (active: boolean) => void;
  __te2MobileCtrlLocked?: boolean;
  ctrl?: boolean;
};

const modifierStates = new WeakMap<MobileSpecialKeyEditor, ModifierState>();
const windowBindings = new WeakMap<Window, Map<MobileEditorRole, MobileSpecialKeyEditor>>();

export interface MobileEditorInputBinding {
  role?: MobileEditorRole;
  host?: HTMLElement;
}


function getEditorInput(editor: MobileSpecialKeyEditor): HTMLTextAreaElement | null {
  const editorDom = editor.getDomNode?.();
  return editorDom?.querySelector<HTMLTextAreaElement>(
    'textarea.inputarea, textarea',
  ) ?? null;
}

export function dispatchMobileEditorKey(
  editor: MobileSpecialKeyEditor,
  key: MobileEditorKey,
  win: Window = window,
  options: {
    useStickyModifiers?: boolean;
    modifiers?: SyntheticKeyModifiers;
  } = {},
): boolean {
  // The host's Jmp button forwards Ctrl+G to the owning editor realm. Run the
  // existing action even if that realm currently has a quick-input open.
  if (options.modifiers?.ctrl && !options.modifiers.alt && !options.modifiers.shift
    && key.key.toLowerCase() === 'g') {
    return runEditorAction(editor, 'editor.action.gotoLine');
  }
  const quickInput = focusedQuickInput(win.document);
  if (quickInput) {
    const state = modifierStates.get(editor);
    dispatchQuickInputKey(quickInput, key, options.modifiers ?? {
      ctrl: Boolean(state?.ctrl), alt: Boolean(state?.alt), shift: Boolean(state?.shift || state?.shiftArmed),
    });
    if (!options.modifiers) state?.consumeOneShot();
    return true;
  }
  let input = getEditorInput(editor);
  if (!input) return false;

  if (win.document.activeElement !== input) {
    editor.focus?.();
    input = getEditorInput(editor);
  }
  if (!input) return false;

  const modifierState = modifierStates.get(editor);
  const useStickyModifiers = options.useStickyModifiers !== false;
  const modifiers = options.modifiers ?? {
    ctrl: useStickyModifiers && Boolean(modifierState?.ctrl),
    alt: useStickyModifiers && Boolean(modifierState?.alt),
    shift: useStickyModifiers && Boolean(modifierState?.shift || modifierState?.shiftArmed),
  };

  if (modifiers.ctrl && modifiers.shift && !modifiers.alt && quickInputAction(editor, key.key)) {
    if (!options.modifiers) modifierState?.consumeOneShot();
    return true;
  }
  dispatchSyntheticEditorKey(input, key, modifiers);
  if (!options.modifiers) modifierState?.consumeOneShot();
  return true;
}

export function openMobileTouchSelectionMenu(
  editor: MobileSpecialKeyEditor,
  win: Window = window,
): boolean {
  const editorDom = editor.getDomNode?.();
  if (!editorDom) return false;
  editorDom.dispatchEvent(new CustomEvent(OPEN_TOUCH_MENU_EVENT, {
    detail: { touchMode: true },
  }));
  modifierStates.get(editor)?.consumeOneShot();
  return true;
}

function createButton(
  doc: Document,
  label: string,
  title: string,
): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'te2-mobile-special-key';
  button.textContent = label;
  button.title = title;
  button.setAttribute('aria-label', title);
  button.tabIndex = -1;
  return button;
}

function createOverlayButton(
  doc: Document,
  label: string,
  title: string,
): HTMLButtonElement {
  const button = createButton(doc, label, title);
  button.classList.add('te2-mobile-special-key-overlay-trigger');
  return button;
}

function bindPointerAction(
  button: HTMLButtonElement,
  action: () => void,
): () => void {
  const handler = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    action();
  };
  button.addEventListener('pointerdown', handler, { passive: false });
  return () => button.removeEventListener('pointerdown', handler);
}

function runEditorAction(
  editor: MobileSpecialKeyEditor,
  actionId: string,
): boolean {
  try { editor.focus?.(); } catch (_) {}
  try {
    const action = editor.getAction?.(actionId);
    if (action?.run) {
      const result = action.run();
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).catch((error: unknown) => {
          console.warn(`[mobile_special_keys] ${actionId} failed`, error);
        });
      }
      return true;
    }
  } catch (error) {
    console.warn(`[mobile_special_keys] ${actionId} failed`, error);
    return false;
  }
  try {
    editor.trigger?.('mobile-special-keys', actionId, null);
    return typeof editor.trigger === 'function';
  } catch (error) {
    console.warn(`[mobile_special_keys] ${actionId} failed`, error);
    return false;
  }
}

function setPressed(button: HTMLButtonElement, active: boolean): void {
  button.classList.toggle('toggle', active);
  button.setAttribute('aria-pressed', String(active));
}

function mobileEditorRole(win: Window): MobileEditorRole {
  try {
    return new URLSearchParams(win.location.search).get('te2_editor_role') === 'secondary'
      ? 'secondary'
      : 'primary';
  } catch {
    return 'primary';
  }
}

export function bindMobileEditorSpecialKeys(
  editor: MobileSpecialKeyEditor,
  win: Window = window,
  onSave: (() => void) | null = null,
  binding: MobileEditorInputBinding = {},
): { dispose(): void } | null {
  const editorDom = editor.getDomNode?.();
  if (!editorDom) return null;
  const standaloneSecondary = binding.role === 'secondary' && !!binding.host?.closest('.te2-secondary-editor')
    && !binding.host.closest('.fe-root');
  if (!standaloneSecondary && !isMobileUserAgent(win.navigator)) {
    return { dispose: bindQuickInputKeys(editor, editorDom.ownerDocument, () => false, () => {}) };
  }
  const host = binding.host ?? editorDom.closest<HTMLElement>('[data-te2-working-editor-host]')
    ?? editorDom.closest<HTMLElement>('#editor-frame');
  if (!host) return null;
  if (!host.contains(editorDom)) throw new Error('Mobile editor input host does not own this editor.');
  const role = binding.role ?? mobileEditorRole(win);
  const appRoot = host.closest<HTMLElement>('.fe-root');
  if (role === 'primary' && !appRoot) return null;
  const editorContainer = role === 'secondary'
    ? host.closest<HTMLElement>('.te2-secondary-editor-body') ?? host
    : host.closest<HTMLElement>('.fe-editor-container') ?? host;

  let bindings = windowBindings.get(win);
  if (!bindings) { bindings = new Map(); windowBindings.set(win, bindings); }
  const ownedBindings = bindings;
  if (ownedBindings.has(role)) throw new Error(`Mobile editor ${role} already has an input binding.`);
  ownedBindings.set(role, editor);
  const sharedPrimary = (): boolean => role === 'secondary' && ownedBindings.has('primary');

  const doc = editorDom.ownerDocument;
  const trigger = createOverlayButton(doc, 'Ctrl', 'Toggle editor special keys');
  trigger.classList.add('te2-mobile-special-key-trigger');

  const hover = createOverlayButton(doc, '', 'Show hover');
  // Match the touch-selection context menu's Hover pointer.
  const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('focusable', 'false');
  const glyph = doc.createElementNS(icon.namespaceURI!, 'path');
  glyph.setAttribute('d', 'M3 3l5 15 3-6 6-3z M15 15l5 5');
  icon.append(glyph);
  hover.append(icon);
  const context = createOverlayButton(doc, 'Ctx', 'Context menu');
  const cut = createOverlayButton(doc, 'Cut', 'Cut selection');
  const copy = createOverlayButton(doc, 'Copy', 'Copy selection');
  const paste = createOverlayButton(doc, 'Paste', 'Paste');
  const saveTrigger = createOverlayButton(doc, 'Save', 'Save current file');
  saveTrigger.classList.add('te2-mobile-special-key-save-trigger');

  const overlay = doc.createElement('div');
  overlay.className = 'te2-mobile-editor-overlay';
  overlay.setAttribute('aria-label', 'Editor mobile actions');
  const overlayLeft = doc.createElement('div');
  overlayLeft.className = 'te2-mobile-editor-overlay-left';
  const overlayRight = doc.createElement('div');
  overlayRight.className = 'te2-mobile-editor-overlay-right';
  overlayLeft.append(trigger, hover, context, cut, copy, paste);
  const keyboard = createRecoveryButton(doc);
  keyboard.addEventListener('pointerdown', e => e.preventDefault());
  keyboard.addEventListener('mousedown', e => e.preventDefault());
  keyboard.addEventListener('click', () => reopenMobileEditorKeyboard(host));
  overlayRight.append(keyboard, saveTrigger);
  overlay.append(overlayLeft, overlayRight);

  const secondWindowShortcut = editorContainer.querySelector<HTMLElement>(
    '.te2-mobile-second-window-trigger',
  );
  if (secondWindowShortcut) overlayLeft.append(secondWindowShortcut);

  const panel = doc.createElement('div');
  panel.className = 'te2-mobile-special-key-panel';
  panel.setAttribute('aria-label', 'Editor special keys');
  const primaryRow = doc.createElement('div');
  primaryRow.className = [
    'te2-mobile-special-key-row',
    'te2-mobile-special-key-primary-row',
  ].join(' ');
  const navigationRow = doc.createElement('div');
  navigationRow.className = [
    'te2-mobile-special-key-row',
    'te2-mobile-special-key-navigation-row',
  ].join(' ');

  const ctrl = createButton(doc, 'Ctrl', 'Control');
  const alt = createButton(doc, 'Alt', 'Alt');
  const select = createButton(doc, 'Sel', 'Toggle selection (Shift)');
  const arrow = (label: string, rotation: number) => {
    const button = createButton(doc, '', label);
    button.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M4 7l4-4 4 4" transform="rotate(${rotation} 8 8)" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return button;
  };
  const left = arrow('Left', 270);
  const up = arrow('Up', 0);
  const down = arrow('Down', 180);
  const right = arrow('Right', 90);

  const tab = createButton(doc, 'Tab', 'Tab');
  const home = createButton(doc, 'Home', 'Home');
  const end = createButton(doc, 'End', 'End');
  const jump = createButton(doc, 'Jmp', 'Go to Line (:)');
  const shift = createButton(doc, 'Shift', 'Shift next key');
  const palette = createButton(doc, 'Cmd', 'Command Palette (Ctrl+Shift+P)');
  const escape = createButton(doc, 'Esc', 'Escape');
  primaryRow.append(escape, shift, select, home, up, end, palette);
  navigationRow.append(tab, ctrl, alt, left, down, right, jump);
  panel.append(primaryRow, navigationRow);

  const ctrlWindow = win as MobileSpecialKeysWindow;
  let syncingCtrl = false;
  let lastCtrlTapAt = Number.NEGATIVE_INFINITY;
  const ctrlButtons = [ctrl];
  const selectButtons = [select];

  const modifierSnapshot = (): MobileEditorModifierState => ({
    ctrl: state.ctrl,
    ctrlLocked: state.ctrlMode === 'locked',
    alt: state.alt,
    shift: state.shift,
    shiftArmed: state.shiftArmed,
  });
  const publishModifierSnapshot = (): void => {
    if (role === 'primary') {
      publishMobileEditorModifierState(win, modifierSnapshot());
    }
  };

  const syncCtrlButtons = (): void => {
    const active = state.ctrlMode !== 'off';
    ctrlButtons.forEach((button) => {
      setPressed(button, active);
      button.classList.toggle('locked', state.ctrlMode === 'locked');
      button.title = state.ctrlMode === 'locked' ? 'Control locked' : 'Control';
      button.setAttribute('aria-label', button.title);
    });
  };
  const setCtrlMode = (mode: CtrlMode, publish = true): void => {
    state.ctrlMode = mode;
    syncCtrlButtons();
    // A shared-page secondary mirrors the primary's modifier projection; it
    // must not publish that projection back into the primary's global helper.
    if (sharedPrimary()) return;
    ctrlWindow.__te2MobileCtrlLocked = mode === 'locked';
    if (!publish) return;
    const active = mode !== 'off';
    ctrlWindow.__androidTerminalCtrlDesired = active;
    syncingCtrl = true;
    try {
      if (typeof ctrlWindow.__androidTerminalSetCtrl === 'function') {
        ctrlWindow.__androidTerminalSetCtrl(active);
      } else {
        ctrlWindow.ctrl = active;
        win.dispatchEvent(new CustomEvent(CTRL_STATE_EVENT, {
          detail: { active },
        }));
      }
    } finally {
      syncingCtrl = false;
    }
    publishModifierSnapshot();
  };
  const setAlt = (active: boolean): void => {
    state.alt = active;
    setPressed(alt, active);
    publishModifierSnapshot();
  };
  const setShift = (active: boolean): void => {
    state.shift = active;
    selectButtons.forEach((button) => setPressed(button, active));
    publishModifierSnapshot();
  };
  const setShiftArmed = (active: boolean): void => {
    state.shiftArmed = active;
    setPressed(shift, active);
    publishModifierSnapshot();
  };
  const initialCtrlMode: CtrlMode = ctrlWindow.ctrl
    ? (ctrlWindow.__te2MobileCtrlLocked ? 'locked' : 'armed')
    : 'off';
  const state: ModifierState = {
    get ctrl() {
      return state.ctrlMode !== 'off';
    },
    ctrlMode: initialCtrlMode,
    alt: false,
    shift: false,
    shiftArmed: false,
    setCtrlMode,
    setAlt,
    setShift,
    setShiftArmed,
    consumeOneShot() {
      if (state.shiftArmed) state.setShiftArmed(false);
      if (state.ctrlMode === 'armed') state.setCtrlMode('off');
      if (state.alt) state.setAlt(false);
    },
  };
  syncCtrlButtons();
  setPressed(alt, false);
  selectButtons.forEach((button) => setPressed(button, false));
  modifierStates.set(editor, state);
  publishModifierSnapshot();

  const syncOverlayOwner = (): void => {
    overlay.hidden = currentMobileEditorOwner(win) !== role;
    overlay.inert = overlay.hidden;
  };
  const onOwnerChanged = (): void => syncOverlayOwner();
  const onEditorFocus = (): void => publishMobileEditorFocus(win, role);
  win.addEventListener(MOBILE_EDITOR_OWNER_EVENT, onOwnerChanged);
  // Capture outside Monaco: its own capture handlers can stop later listeners
  // on editorDom as well as bubbling. Reuse the secondary mount's ownership rule.
  const releaseFocusCapture = bindMobileEditorFocusCapture(host, win, role);
  syncOverlayOwner();
  if (doc.activeElement && editorDom.contains(doc.activeElement)) {
    onEditorFocus();
  }

  const onSpecialKeyRequest = (event: Event): void => {
    const detail = (
      event as CustomEvent<MobileEditorSpecialKeyRequestDetail>
    ).detail;
    if (!detail || detail.role !== role || currentMobileEditorOwner(win) !== role) return;
    const handled = dispatchMobileEditorKey(editor, detail.key, win, {
      useStickyModifiers: false,
      modifiers: detail.modifiers,
    });
    if (handled) markMobileEditorSpecialKeyHandled(event);
  };
  win.addEventListener(
    MOBILE_EDITOR_SPECIAL_KEY_REQUEST_EVENT,
    onSpecialKeyRequest,
  );

  let terminalFocused = Boolean(
    doc.activeElement
    && doc.getElementById('terminal-container')?.contains(doc.activeElement),
  );
  const syncTerminalFocus = (event: Event): void => {
    const detail = (event as CustomEvent<{ active?: boolean }>).detail;
    const active = Boolean(detail?.active);
    if (terminalFocused === active) return;
    state.consumeOneShot();
    terminalFocused = active;
  };
  win.addEventListener(TERMINAL_SPECIAL_KEY_FOCUS_EVENT, syncTerminalFocus);

  const syncCtrl = (event: Event): void => {
    if (syncingCtrl) return;
    const detail = (event as CustomEvent<{ active?: boolean }>).detail;
    const active = Boolean(detail?.active);
    if (!active && state.shiftArmed) state.setShiftArmed(false);
    if (!active && state.ctrlMode === 'locked') {
      state.setCtrlMode('locked');
      return;
    }
    const previousMode = state.ctrlMode;
    state.setCtrlMode(
      active
        ? (ctrlWindow.__te2MobileCtrlLocked ? 'locked' : 'armed')
        : 'off',
      false,
    );
    if (role === 'primary') {
      publishModifierSnapshot();
    } else {
      publishMobileEditorModifierState(win, modifierSnapshot());
    }
    if (role === 'secondary' && !active && previousMode === 'armed') {
      publishMobileEditorModifiersConsumed(win, role);
    }
  };
  win.addEventListener(CTRL_STATE_EVENT, syncCtrl);

  const applyProjectedModifiers = (detail: MobileEditorModifierState): void => {
    const nextCtrlMode: CtrlMode = detail.ctrl
      ? (detail.ctrlLocked ? 'locked' : 'armed')
      : 'off';
    if (state.ctrlMode !== nextCtrlMode) state.setCtrlMode(nextCtrlMode);
    if (state.alt !== detail.alt) state.setAlt(detail.alt);
    if (state.shift !== Boolean(detail.shift)) state.setShift(Boolean(detail.shift));
    if (state.shiftArmed !== Boolean(detail.shiftArmed)) state.setShiftArmed(Boolean(detail.shiftArmed));
  };
  const syncProjectedModifiers = (event: Event): void => {
    if (role !== 'secondary') return;
    const detail = (
      event as CustomEvent<MobileEditorModifierState>
    ).detail;
    if (detail) applyProjectedModifiers(detail);
  };
  win.addEventListener(MOBILE_EDITOR_MODIFIER_STATE_EVENT, syncProjectedModifiers);
  if (role === 'secondary') {
    applyProjectedModifiers(currentMobileEditorModifiers(win));
  }

  const consumeSecondaryModifiers = (event: Event): void => {
    const detail = (
      event as CustomEvent<{ role?: MobileEditorRole }>
    ).detail;
    if (detail?.role !== role && !(role === 'primary' && detail?.role === 'secondary')) return;
    state.consumeOneShot();
    publishModifierSnapshot();
  };
  win.addEventListener(
    MOBILE_EDITOR_MODIFIERS_CONSUMED_EVENT,
    consumeSecondaryModifiers,
  );

  const dispatchActiveKey = (key: MobileEditorKey): void => {
    if (terminalFocused) {
      const handled = requestTerminalSpecialKey(win, key, {
        ctrl: state.ctrl,
        alt: state.alt,
        shift: state.shift || state.shiftArmed,
      });
      if (handled) state.consumeOneShot();
      return;
    }
    const owner = currentMobileEditorOwner(win);
    if (role === 'primary' && owner === 'secondary') {
      const handled = requestMobileEditorSpecialKey(
        win,
        owner,
        key,
        { ...modifierSnapshot(), shift: state.shift || state.shiftArmed },
      );
      if (handled) state.consumeOneShot();
      return;
    }
    dispatchMobileEditorKey(editor, key, win);
  };

  const bindRepeatingKey = (
    button: HTMLButtonElement,
    key: MobileEditorKey,
  ): (() => void) => {
    let target: 'terminal' | MobileEditorRole | null = null;
    let modifiers: SyntheticKeyModifiers | null = null;
    let handled = false;
    const dispatch = (): void => {
      if (!target || !modifiers) return;
      let currentHandled = false;
      if (target === 'terminal') {
        currentHandled = requestTerminalSpecialKey(win, key, modifiers);
      } else if (target === 'secondary' && role === 'primary') {
        currentHandled = requestMobileEditorSpecialKey(
          win,
          target,
          key,
          modifiers,
        );
      } else {
        currentHandled = dispatchMobileEditorKey(editor, key, win, {
          useStickyModifiers: false,
          modifiers,
        });
      }
      handled = currentHandled || handled;
    };
    return bindPointerHoldRepeat(button, {
      start() {
        target = terminalFocused
          ? 'terminal'
          : (role === 'primary' ? currentMobileEditorOwner(win) : role);
        modifiers = { ...modifierSnapshot(), shift: state.shift || state.shiftArmed };
        handled = false;
        dispatch();
      },
      repeat: dispatch,
      finish() {
        if (handled) state.consumeOneShot();
        target = null;
        modifiers = null;
        handled = false;
      },
    }, { window: win });
  };

  const handleCtrlTap = (): void => {
    const now = Date.now();
    if (state.ctrlMode === 'locked') {
      lastCtrlTapAt = Number.NEGATIVE_INFINITY;
      state.setCtrlMode('off');
      return;
    }
    if (
      state.ctrlMode === 'armed'
      && now - lastCtrlTapAt <= CTRL_DOUBLE_TAP_MS
    ) {
      lastCtrlTapAt = Number.NEGATIVE_INFINITY;
      state.setCtrlMode('locked');
      return;
    }
    if (state.ctrlMode === 'armed') {
      lastCtrlTapAt = Number.NEGATIVE_INFINITY;
      state.setCtrlMode('off');
      return;
    }
    lastCtrlTapAt = now;
    state.setCtrlMode('armed');
  };

  const overlayTools = [hover, context, cut, copy, paste];
  const setPanelOpen = (open: boolean): void => {
    panel.hidden = !open;
    overlayTools.forEach((button) => {
      button.hidden = !open;
    });
    saveTrigger.hidden = !open;
    appRoot?.classList.toggle('te2-mobile-special-keys-open', open);
    trigger.setAttribute('aria-expanded', String(open));
    if (role === 'primary') publishMobileEditorPanelState(win, open);
  };

  const syncPanelState = (event: Event): void => {
    if (role !== 'secondary') return;
    const detail = (event as CustomEvent<{ open?: boolean }>).detail;
    setPanelOpen(Boolean(detail?.open));
  };
  win.addEventListener(MOBILE_EDITOR_PANEL_STATE_EVENT, syncPanelState);

  const handlePanelToggle = (event: Event): void => {
    if (role !== 'primary') return;
    const detail = (event as CustomEvent<MobileEditorPanelToggleDetail>).detail;
    if (detail?.role !== 'secondary') return;
    setPanelOpen(Boolean(panel.hidden));
    markMobileEditorPanelToggleHandled(event);
  };
  win.addEventListener(MOBILE_EDITOR_PANEL_TOGGLE_EVENT, handlePanelToggle);

  const cleanups = [
    bindExtraKeyHaptics(panel),
    bindExtraKeyHaptics(overlay),
    bindQuickInputKeys(editor, doc, () => state.shiftArmed, () => {
      state.consumeOneShot();
      if (role === 'secondary') publishMobileEditorModifiersConsumed(win, role);
    }, () => !state.ctrl && !state.alt, () => state.alt),
    bindPointerAction(shift, () => state.setShiftArmed(!state.shiftArmed)),
    bindPointerAction(palette, () => {
      const owner = currentMobileEditorOwner(win);
      if (role === 'primary' && owner === 'secondary') {
        requestMobileEditorSpecialKey(win, owner, { key: 'p', code: 'KeyP', keyCode: 80 }, { ctrl: true, alt: false, shift: true });
      } else quickInputAction(editor, 'p');
      state.consumeOneShot();
    }),
    bindPointerAction(jump, () => {
      const owner = currentMobileEditorOwner(win);
      if (role === 'primary' && owner === 'secondary') {
        requestMobileEditorSpecialKey(win, owner, { key: 'g', code: 'KeyG', keyCode: 71 }, { ctrl: true, alt: false, shift: false });
      } else runEditorAction(editor, 'editor.action.gotoLine');
      state.consumeOneShot();
    }),
    bindPointerAction(escape, () => dispatchActiveKey({ key: 'Escape', code: 'Escape', keyCode: 27 })),
    bindPointerAction(trigger, () => {
      if (role === 'secondary' && !standaloneSecondary) {
        requestMobileEditorPanelToggle(win, role);
        return;
      }
      setPanelOpen(Boolean(panel.hidden));
    }),
    bindPointerAction(saveTrigger, () => {
      state.consumeOneShot();
      onSave?.();
    }),
    bindPointerAction(hover, () => {
      state.consumeOneShot();
      runEditorAction(editor, 'editor.action.showHover');
    }),
    bindPointerAction(ctrl, handleCtrlTap),
    bindPointerAction(alt, () => state.setAlt(!state.alt)),
    bindPointerAction(select, () => state.setShift(!state.shift)),
    bindPointerAction(context, () => openMobileTouchSelectionMenu(editor, win)),
    bindPointerAction(cut, () => {
      state.consumeOneShot();
      runEditCommand(editor, 'cut');
    }),
    bindPointerAction(copy, () => {
      state.consumeOneShot();
      runEditCommand(editor, 'copy');
    }),
    bindPointerAction(paste, () => {
      state.consumeOneShot();
      runEditCommand(editor, 'paste');
    }),
    bindRepeatingKey(left, {
      key: 'ArrowLeft',
      code: 'ArrowLeft',
      keyCode: 37,
    }),
    bindRepeatingKey(up, {
      key: 'ArrowUp',
      code: 'ArrowUp',
      keyCode: 38,
    }),
    bindRepeatingKey(down, {
      key: 'ArrowDown',
      code: 'ArrowDown',
      keyCode: 40,
    }),
    bindRepeatingKey(right, {
      key: 'ArrowRight',
      code: 'ArrowRight',
      keyCode: 39,
    }),
    bindPointerAction(tab, () => dispatchActiveKey({
      key: 'Tab',
      code: 'Tab',
      keyCode: 9,
    })),
    bindPointerAction(home, () => dispatchActiveKey({
      key: 'Home',
      code: 'Home',
      keyCode: 36,
    })),
    bindPointerAction(end, () => dispatchActiveKey({
      key: 'End',
      code: 'End',
      keyCode: 35,
    })),
  ];

  if (role === 'primary') appRoot?.append(panel);
  else if (standaloneSecondary) editorContainer.append(panel);
  editorContainer.append(overlay);
  setPanelOpen(currentMobileEditorPanelState(win));

  let disposed = false;
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanups.forEach((cleanup) => cleanup());
      win.removeEventListener(
        TERMINAL_SPECIAL_KEY_FOCUS_EVENT,
        syncTerminalFocus,
      );
      win.removeEventListener(CTRL_STATE_EVENT, syncCtrl);
      win.removeEventListener(MOBILE_EDITOR_OWNER_EVENT, onOwnerChanged);
      win.removeEventListener(
        MOBILE_EDITOR_SPECIAL_KEY_REQUEST_EVENT,
        onSpecialKeyRequest,
      );
      win.removeEventListener(
        MOBILE_EDITOR_MODIFIER_STATE_EVENT,
        syncProjectedModifiers,
      );
      win.removeEventListener(
        MOBILE_EDITOR_MODIFIERS_CONSUMED_EVENT,
        consumeSecondaryModifiers,
      );
      win.removeEventListener(MOBILE_EDITOR_PANEL_STATE_EVENT, syncPanelState);
      win.removeEventListener(MOBILE_EDITOR_PANEL_TOGGLE_EVENT, handlePanelToggle);
      releaseFocusCapture();
      if (modifierStates.get(editor) === state) {
        if (!sharedPrimary()) {
          state.setCtrlMode('off');
          state.setAlt(false);
          state.setShift(false);
        }
        modifierStates.delete(editor);
      }
      if (ownedBindings.get(role) === editor) ownedBindings.delete(role);
      if (!ownedBindings.size) windowBindings.delete(win);
      if (role === 'secondary' && currentMobileEditorOwner(win) === role) {
        publishMobileEditorFocus(win, 'primary');
      }
      if (role === 'primary') appRoot?.classList.remove('te2-mobile-special-keys-open');
      const retainedSecondWindow = overlayLeft.querySelector<HTMLElement>(
        '.te2-mobile-second-window-trigger',
      );
      if (retainedSecondWindow) editorContainer.append(retainedSecondWindow);
      panel.remove();
      overlay.remove();
    },
  };
}
