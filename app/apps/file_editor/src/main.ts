
// Code Viewer (CM6) — typed source for the stable framework entrypoint.
// Imports resolve to files produced by scripts/vendor_cm6.sh
import * as CM from '/static/vendor/codemirror.1/codemirror.bundle.js';
import type { Extension } from '@codemirror/state';
import type { EditorView as EditorViewType } from '@codemirror/view';
import { errorMessage, normalizeState, readDocument, unwrapObject, pickerChoice } from './contracts';
import type { AppApi, HostBridge, StoredEditorState } from './contracts';

// Core
const EditorState = CM.EditorState;
const { EditorView, keymap, highlightActiveLine, highlightActiveLineGutter, lineNumbers } = CM;
const defaultKeymap   = CM.defaultKeymap   || [];
const history         = CM.history         || (() => []);
const historyKeymap   = CM.historyKeymap   || [];
const searchKeymap    = CM.searchKeymap    || [];
const indentWithTab   = CM.indentWithTab   || (() => {});
const syntaxHighlighting = CM.syntaxHighlighting || (() => []);
const StreamLanguage  = CM.StreamLanguage;
const defaultHighlightStyle = CM.defaultHighlightStyle || null;
const { undo, redo, oneDark, search, openSearchPanel, termuxTheme } = CM;

const THEMES: Record<string, Extension | null> = {
  'cm6-dark': EditorView.theme({}, {dark: true}), // Keep a basic dark as default
  'one-dark': oneDark || null,
  'termux': termuxTheme ? termuxTheme() : null
};

const zebraStripes = EditorView.theme({
  '& .cm-line:nth-child(even)': {
    backgroundColor: 'rgba(128, 128, 128, 0.1)'
  },
  '.cm-dark & .cm-line:nth-child(even)': {
    backgroundColor: 'rgba(255, 255, 255, 0.05)'
  }
});

// Languages (fallbacks are no-ops if missing in your bundle)
const javascript = CM.javascript || (() => []);
const jsonLang   = CM.json       || (() => []);
const python     = CM.python     || (() => []);
const htmlLang   = CM.html       || (() => []);
const cssLang    = CM.css        || (() => []);
const markdown   = CM.markdown   || (() => []);
const xmlLang    = CM.xml        || (() => []);

// Shell (legacy) — wrap if present in the bundle
const shellLang = () => {
  const mode = CM.shell || CM.shellMode || CM.modeShell;
  return (mode && StreamLanguage) ? StreamLanguage.define(mode) : null;
};

// ---- host/api contract (injected by framework) ----
/* global host, api */
export default async function initFileEditor(rootEl: HTMLElement, api: AppApi, host: HostBridge): Promise<void> {

window.host = host;
window.api  = api;
const sidebarParams = new URLSearchParams(window.location.search);
const sidebarHostId = sidebarParams.get('te2_host_id') || '';
async function publishSidebarFile(path: string): Promise<void> {
  if (!sidebarHostId) return;
  try {
    await apiPost('sidebar/window/state', {
      host_id: sidebarHostId, token_id: sidebarParams.get('te2_token_id') || '',
      console_worker_id: sidebarParams.get('te2_console_worker_id') || '', file: path,
    });
  } catch (error) {
    console.warn('[file_editor] Sidebar file state publication failed', error);
  }
}
const HOME_DIR = '~';
const HOME_PREFIX = `${HOME_DIR}/`;

// DOM helpers
function requireEl(selector: string, scope: ParentNode = rootEl): HTMLElement {
  const el = scope.querySelector(selector);
  if (!(el instanceof HTMLElement)) throw new Error(`Missing element: ${selector}`);
  return el;
}

const container = requireEl('#editor-container');
const cmHost = requireEl('#cm6-host');

// Title/status & chrome
const fileNameEl = requireEl('#fe-file-name');
const filePathEl = requireEl('#fe-file-path');
const statusEl = requireEl('#fe-status');

// Menus (ids must match template.html)
const menuFileBtn = requireEl('#menu-file-btn');
const menuFileDD  = requireEl('#menu-file-dd');
const menuEditBtn = requireEl('#menu-edit-btn');
const menuEditDD  = requireEl('#menu-edit-dd');
const menuViewBtn = requireEl('#menu-view-btn');
const menuViewDD  = requireEl('#menu-view-dd');
const menuThemeBtn= requireEl('#menu-theme-btn');
const menuThemeDD = requireEl('#menu-theme-dd');
const themeMenuItems = Array.from(menuThemeDD.querySelectorAll<HTMLElement>('[data-theme]'));

const btnBrowse   = requireEl('#fe-browse');
const miNew       = requireEl('#mi-new');
const miOpen      = requireEl('#mi-open');
const miSave      = requireEl('#mi-save');
const miSaveAs    = requireEl('#mi-saveas');
const miClose     = requireEl('#mi-close');
const miQuit      = requireEl('#mi-quit');

const miUndo      = requireEl('#mi-undo');
const miRedo      = requireEl('#mi-redo');
const miCut       = requireEl('#mi-cut');
const miCopy      = requireEl('#mi-copy');
const miPaste     = requireEl('#mi-paste');
const miSelectAll = requireEl('#mi-selectall');

const miToggleLines   = requireEl('#mi-toggle-lines');
const miToggleShading = requireEl('#mi-toggle-shading');
const miToggleSyntax  = requireEl('#mi-toggle-syntax');
const miToggleWrap    = requireEl('#mi-toggle-wrap');
const miFind          = requireEl('#mi-find');
const miGoto          = requireEl('#mi-goto');

const confirmModal = requireEl('#fe-confirm');
const confirmClose = requireEl('#fe-confirm-close');
const btnDiscard   = requireEl('#fe-discard');
const btnSaveConfirm = requireEl('#fe-save-confirm');
const btnCancel    = requireEl('#fe-cancel');

// ---------- small utils ----------
function simplifyAbsolute(path: string): string {
  if (!path) return '/';
  const homeRelative = path === '~' || path.startsWith('~/');
  const segments: string[] = [];
  const parts = (homeRelative ? path.slice(1) : path).split('/');
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (segments.length && segments.at(-1) !== '..') segments.pop();
      else if (homeRelative) segments.push('..');
      continue;
    }
    segments.push(part);
  }
  return homeRelative ? HOME_DIR + (segments.length ? '/' + segments.join('/') : '') : '/' + segments.join('/');
}

function toAbsolute(path: string | null | undefined, base: string | null = null, homeDir=HOME_DIR): string {
  if (!path) return simplifyAbsolute(base || homeDir);
  let value = String(path).trim();
  if (!value) return simplifyAbsolute(base || homeDir);
  if (value === '~') return homeDir;
  if (value.startsWith('~/')) return simplifyAbsolute(`${homeDir}/${value.slice(2)}`);
  if (value.startsWith('/')) return simplifyAbsolute(value);
  const origin = toAbsolute(base || homeDir, null, homeDir);
  return simplifyAbsolute(`${origin.replace(/\/+$/, '')}/${value}`);
}

function parentDir(path: string): string {
  const abs = toAbsolute(path || HOME_DIR);
  if (abs === '/' || abs === '') return '/';
  if (abs === HOME_DIR) return HOME_DIR;
  const trimmed = abs.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  if (idx <= 0) return '/';
  return trimmed.slice(0, idx) || '/';
}

function basename(path: string): string {
  const abs = toAbsolute(path || HOME_DIR);
  if (abs === '/') return '/';
  const parts = abs.split('/');
  return parts[parts.length - 1] || '/';
}

function detectLanguageFromFilename(filename: string): string | null {
  if (!filename) return null;
  const parts = String(filename).toLowerCase().split('.');
  if (parts.length < 2) return null;
  const ext = parts.pop();
  const map: Record<string, string> = {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
    json: 'json', css: 'css', scss: 'css', less: 'css',
    html: 'html', htm: 'html',
    md: 'markdown', markdown: 'markdown',
    py: 'python', pyw: 'python',
    sh: 'shell', bash: 'shell', zsh: 'shell',
    ksh: 'shell', csh: 'shell', tcsh: 'shell',
    xml: 'xml', svg: 'xml',
  };
  return ext ? map[ext] || null : null;
}

function setMenuChecked(element: HTMLElement | null, checked: boolean): void {
  if (!element) return;
  element.classList.toggle('fe-menu-item-checked', !!checked);
  element.setAttribute('aria-checked', checked ? 'true' : 'false');
}

function formatDisplayPath(path: string): string {
  const abs = toAbsolute(path || HOME_DIR);
  if (abs === HOME_DIR) return '~';
  if (abs.startsWith(HOME_PREFIX)) return `~/${abs.slice(HOME_PREFIX.length)}`;
  return abs;
}

// ---------- Editor state ----------
let view: EditorViewType | null = null;
let currentPath = '';
let currentPathExists = false;
let lastSavedContent = '';
let unsaved = false;
let showLineNumbers = true;
let showLineShading = false; // cosmetic; not implemented for CM6 here
let showSyntaxHighlight = true;
let wordWrap = false;
let currentTheme = 'cm6-dark';
let lastPickerPath = HOME_DIR;
let currentModeLanguage: string | null = null;
const preferences = createEditorPreferences({ storage: () => window.localStorage, themes: THEMES });
function persistPreferences() {
  preferences.save({ showLineNumbers, showLineShading, showSyntaxHighlight, wordWrap, theme: currentTheme });
}

function makeExtensions() {
  const exts: Extension[] = [
    history(),
    search(),
    keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
    highlightActiveLine(),
  ];
  if (showLineNumbers) exts.push(lineNumbers(), highlightActiveLineGutter());
  if (showSyntaxHighlight && defaultHighlightStyle) {
    exts.push(syntaxHighlighting(defaultHighlightStyle, { fallback: true }));
  }
  if (wordWrap) {
    exts.push(EditorView.lineWrapping);
  }
  if (showLineShading) {
    exts.push(zebraStripes);
  }

  // Theme
  const theme = THEMES[currentTheme] || THEMES['cm6-dark'];
  if (theme) exts.push(theme);

  // Language
  const lang = (currentModeLanguage || 'text');
  switch (lang) {
    case 'javascript': exts.push(javascript()); break;
    case 'json': exts.push(jsonLang()); break;
    case 'python': exts.push(python()); break;
    case 'html': exts.push(htmlLang()); break;
    case 'css': exts.push(cssLang()); break;
    case 'markdown': exts.push(markdown()); break;
    case 'xml': exts.push(xmlLang()); break;
    case 'shell': { const s = shellLang(); if (s) exts.push(s); } break;
    default: break;
  }
  return exts;
}

function createView(docText='') {
  if (view) view.destroy();
  const state = EditorState.create({
    doc: docText,
    extensions: makeExtensions(),
  });
  view = new EditorView({ state, parent: cmHost });
  view.dom.style.flex = '1';
  view.dom.style.height = '100%';
  view.focus();
}

function getText() { return view ? view.state.doc.toString() : ''; }
function setText(t: string) { createView(t); }

function markUnsaved(flag: boolean) {
  unsaved = !!flag;
  fileNameEl.classList.toggle('fe-unsaved', unsaved);
  statusEl.textContent = unsaved ? 'Unsaved changes' : '';
}

// ---------- API helpers ----------
async function apiGet(path: string) {
  return readDocument(await api.get(path));
}
async function apiPost(path: string, body: Record<string, unknown>) {
  return unwrapObject(await api.post(path, body));
}

// ---------- File ops ----------
function updatePathDisplay() {
  if (!currentPath) {
    fileNameEl.textContent = 'Untitled';
    fileNameEl.title = 'Untitled';
    filePathEl.textContent = 'No file open';
    filePathEl.title = '';
    return;
  }
  const abs = toAbsolute(currentPath, null, HOME_DIR);
  fileNameEl.textContent = basename(abs);
  fileNameEl.title = basename(abs);
  filePathEl.textContent = formatDisplayPath(abs);
  filePathEl.title = abs;
}

async function openFile(path: string) {
  if (!path) throw new Error('Path is empty');
  statusEl.textContent = 'Opening...';
  try {
    const payload = await apiGet(`read?path=${encodeURIComponent(path)}`);
    const resolved = toAbsolute(payload.path || path, null, HOME_DIR);
    currentPath = resolved;
    currentPathExists = true;
    lastPickerPath = parentDir(resolved);
    currentModeLanguage = detectLanguageFromFilename(resolved);
    setText(payload.content || '');
    lastSavedContent = getText();
    markUnsaved(false);
    updatePathDisplay();
    statusEl.textContent = '';
    void publishSidebarFile(currentPath);
  } catch (e) {
    statusEl.textContent = '';
    host.toast(`Failed to open: ${errorMessage(e)}`);
    throw e;
  }
}

async function saveFile() {
  if (!currentPath || !currentPathExists) return saveAsDialog();
  statusEl.textContent = 'Saving...';
  try {
    const content = getText();
    await apiPost('write', { path: currentPath, content });
    lastSavedContent = content;
    markUnsaved(getText() !== content);
    host.toast('Saved');
    return !unsaved;
  } catch (e) {
    host.toast(`Save failed: ${errorMessage(e)}`);
    return false;
  } finally {
    statusEl.textContent = '';
  }
}

async function saveAsDialog() {
  const target = await pickSaveTarget();
  if (!target || !target.path) return false;
  if (target.existed && !(await window.teUI.dialog.confirm('File exists. Overwrite?'))) return false;
  statusEl.textContent = 'Saving...';
  try {
    const content = getText();
    await apiPost('write', { path: target.path, content });
    currentPath = toAbsolute(target.path, null, HOME_DIR);
    currentPathExists = true;
    lastPickerPath = parentDir(currentPath);
    currentModeLanguage = detectLanguageFromFilename(currentPath);
    lastSavedContent = content;
    markUnsaved(getText() !== content);
    updatePathDisplay();
    void publishSidebarFile(currentPath);
    host.toast('Saved');
    return !unsaved;
  } catch (e) {
    host.toast(`Save failed: ${errorMessage(e)}`);
    return false;
  } finally {
    statusEl.textContent = '';
  }
}

// ---------- Picker helpers (shared modal provided by framework) ----------
function pickerAvailable() {
  return window.teFilePicker && typeof window.teFilePicker.openFile === 'function';
}
async function pickFile(startPath?: string) {
  const picker = window.teFilePicker;
  if (!pickerAvailable() || !picker) { host.toast('File picker unavailable'); return null; }
  const baseStart = startPath || (currentPath ? parentDir(currentPath) : lastPickerPath);
  const initial = toAbsolute(baseStart, null, HOME_DIR);
  try {
    const choice = pickerChoice(await picker.openFile({ title:'Open File', startPath:initial, selectLabel:'Open' }));
    if (choice && choice.path) { lastPickerPath = parentDir(choice.path); return choice.path; }
    return null;
  } catch (e) {
    if (errorMessage(e) === 'cancelled') return null;
    host.toast(errorMessage(e) || 'Browse failed');
    return null;
  }
}
async function pickSaveTarget() {
  const picker = window.teFilePicker;
  if (!pickerAvailable() || !picker) { host.toast('File picker unavailable'); return null; }
  const baseDir = currentPath ? parentDir(currentPath) : lastPickerPath;
  const initialDir = toAbsolute(baseDir, null, HOME_DIR);
  try {
    const result = await picker.saveFile({
      title:'Save As', startPath: initialDir, filename: currentPath ? basename(currentPath) : '', selectLabel:'Save'
    });
    return pickerChoice(result);
  } catch (e) {
    if (errorMessage(e) === 'cancelled') return null;
    host.toast(errorMessage(e) || 'Save cancelled');
    return null;
  }
}

// ---------- Menu & keyboard wiring ----------
function closeAllMenus() { menuFileDD.classList.remove('show'); menuEditDD.classList.remove('show'); menuViewDD.classList.remove('show'); menuThemeDD.classList.remove('show'); }
function bindMenuToggle(el: HTMLElement | null, action: () => unknown): void {
  if (!el) return;
  const run = () => { closeAllMenus(); action(); };
  el.addEventListener('click', run);
  el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); run(); } });
}

menuFileBtn.addEventListener('click', (e) => { e.stopPropagation(); const open = menuFileDD.classList.toggle('show'); if (open){menuEditDD.classList.remove('show'); menuViewDD.classList.remove('show'); menuThemeDD.classList.remove('show');}});
menuEditBtn.addEventListener('click', (e) => { e.stopPropagation(); const open = menuEditDD.classList.toggle('show'); if (open){menuFileDD.classList.remove('show'); menuViewDD.classList.remove('show'); menuThemeDD.classList.remove('show');}});
menuViewBtn.addEventListener('click', (e) => { e.stopPropagation(); const open = menuViewDD.classList.toggle('show'); if (open){menuFileDD.classList.remove('show'); menuEditDD.classList.remove('show'); menuThemeDD.classList.remove('show');}});
menuThemeBtn.addEventListener('click', (e) => { e.stopPropagation(); const open = menuThemeDD.classList.toggle('show'); if (open){menuFileDD.classList.remove('show'); menuEditDD.classList.remove('show'); menuViewDD.classList.remove('show');}});
document.addEventListener('click', () => closeAllMenus());

bindMenuToggle(miNew, () => {
  return guardedNavigation(() => {
  currentPath = ''; currentPathExists = false; lastPickerPath = HOME_DIR; currentModeLanguage = null;
  setText(''); lastSavedContent = ''; markUnsaved(false); updatePathDisplay();
  });
});
bindMenuToggle(miOpen, async () => { const p = await pickFile(); if (p) await guardedNavigation(() => openFile(p)); });
bindMenuToggle(miSave, () => saveFile());
bindMenuToggle(miSaveAs, () => saveAsDialog());
bindMenuToggle(miClose, () => guardedNavigation(() => { currentPath=''; currentPathExists=false; lastPickerPath=HOME_DIR; currentModeLanguage=null; setText(''); lastSavedContent=''; markUnsaved(false); updatePathDisplay(); }));
bindMenuToggle(miQuit, () => guardedNavigation(() => { try{ host.clearState(); }catch{} currentPath=''; currentPathExists=false; setText(''); lastSavedContent=''; markUnsaved(false); updatePathDisplay(); }));

bindMenuToggle(miUndo, () => { if (view && undo) undo(view); });
bindMenuToggle(miRedo, () => { if (view && redo) redo(view); });
bindMenuToggle(miCut,  () => document.execCommand('cut'));
bindMenuToggle(miCopy, () => document.execCommand('copy'));
bindMenuToggle(miPaste, async () => {
  try {
    const text = await navigator.clipboard?.readText?.();
    if (text != null && view) {
      view.dispatch({ changes: { from: view.state.selection.main.from, to: view.state.selection.main.to, insert: text } });
      return;
    }
  } catch {}
  document.execCommand('paste');
});
bindMenuToggle(miSelectAll, () => {
  if (!view) return;
  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  view.focus();
});

bindMenuToggle(miToggleLines, () => { showLineNumbers = !showLineNumbers; persistPreferences(); setMenuChecked(miToggleLines, showLineNumbers); createView(getText()); });
bindMenuToggle(miToggleShading, () => { showLineShading = !showLineShading; persistPreferences(); setMenuChecked(miToggleShading, showLineShading); createView(getText()); });
bindMenuToggle(miToggleSyntax, () => { showSyntaxHighlight = !showSyntaxHighlight; persistPreferences(); setMenuChecked(miToggleSyntax, showSyntaxHighlight); createView(getText()); });
bindMenuToggle(miToggleWrap, () => {
  wordWrap = !wordWrap; setMenuChecked(miToggleWrap, wordWrap);
  persistPreferences();
  createView(getText());
});
bindMenuToggle(miFind, () => { if (view && openSearchPanel) openSearchPanel(view); });
bindMenuToggle(miGoto, async () => { const input = await window.teUI.dialog.prompt('Go to line'); const line = Number.parseInt(input || '', 10); if (!Number.isNaN(line) && view) { const ln = Math.max(1, line); const pos = view.state.doc.line(ln).from; view.dispatch({ selection:{anchor:pos}, scrollIntoView:true }); view.focus(); } });

btnBrowse.addEventListener('click', async () => { const path = await pickFile(); if (path) await guardedNavigation(() => openFile(path)); });

// Unsaved tracking
function onAnyChange() {
  const now = getText();
  markUnsaved(now !== lastSavedContent);
}
const changeObserver = new MutationObserver(onAnyChange);
const observeEditor = () => {
  changeObserver.disconnect();
  if (view?.dom) changeObserver.observe(view.dom, { childList:true, subtree:true, characterData:true });
};
const reobserve = () => setTimeout(observeEditor, 0);

// Initialize editor
createView('');
reobserve();

// ---------- Confirm modal ----------
function showConfirm() {
  confirmModal.classList.add('show');
  confirmModal.setAttribute('aria-hidden', 'false');
}
function hideConfirm() {
  confirmModal.classList.remove('show');
  confirmModal.setAttribute('aria-hidden', 'true');
}
let confirmResolve: ((accepted: boolean) => void) | null = null;
let confirmSaving = false;
function finishConfirm(accepted: boolean) {
  const resolve = confirmResolve;
  confirmResolve = null;
  hideConfirm();
  resolve?.(accepted);
}
const guardedNavigation = createGuardedNavigation({
  needsConsent: () => unsaved,
  confirm: () => new Promise<boolean>(resolve => { confirmResolve = resolve; showConfirm(); }),
});
confirmClose.addEventListener('click', () => { if (!confirmSaving) finishConfirm(false); });
btnCancel.addEventListener('click', () => { if (!confirmSaving) finishConfirm(false); });
btnDiscard.addEventListener('click', () => {
  if (confirmSaving) return;
  setText(lastSavedContent);
  markUnsaved(false);
  finishConfirm(true);
});
btnSaveConfirm.addEventListener('click', async () => {
  if (confirmSaving) return;
  confirmSaving = true;
  try { if (await saveFile()) finishConfirm(true); }
  finally { confirmSaving = false; }
});

// ---------- State load/init ----------
host.setTitle('Code Viewer (CM6)');
const state: StoredEditorState = normalizeState(host.loadState({
  lastPath: null, draft: null,
  showLineNumbers: true, showLineShading: false,
  showSyntaxHighlight: true, wordWrap: false, theme: 'cm6-dark',
}));
if (sidebarHostId) {
  // Shared app settings are not authority for another slot's file/draft.
  state.lastPath = null;
  state.draft = null;
}

const savedPreferences = preferences.load(state);
showLineNumbers = savedPreferences.showLineNumbers;
showLineShading = savedPreferences.showLineShading;
showSyntaxHighlight = savedPreferences.showSyntaxHighlight;
wordWrap = savedPreferences.wordWrap;
currentTheme = savedPreferences.theme;
persistPreferences();
setMenuChecked(miToggleLines, showLineNumbers);
setMenuChecked(miToggleShading, showLineShading);
setMenuChecked(miToggleSyntax, showSyntaxHighlight);
setMenuChecked(miToggleWrap, wordWrap);


// Theme menu
themeMenuItems.forEach((item) => {
  const themeId = item.getAttribute('data-theme') || '';
  // Check if the theme exists in our map (and isn't null)
  const isAvailable = !!THEMES[themeId];

  if (!isAvailable) {
    // This hides the Solarized examples from the menu
    item.style.display = 'none';
  }

  // Set the initial checkmark on the correct theme
  setMenuChecked(item, themeId === currentTheme);

  const handle = () => {
    if (isAvailable) {
      currentTheme = themeId;
      persistPreferences();
      // Update checkmarks for all items
      themeMenuItems.forEach((it) => {
        setMenuChecked(it, it.getAttribute('data-theme') === currentTheme);
      });
      createView(getText());
    } else {
      host.toast(`Theme "${themeId}" is not available.`);
    }
  };

  item.addEventListener('click', () => { closeAllMenus(); handle(); });
  item.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); closeAllMenus(); handle(); } });
});

createView(state.draft || '');
lastSavedContent = state.draft ? '' : getText();
markUnsaved(!!state.draft);
updatePathDisplay();

// Open file via URL param
const params = new URLSearchParams(window.location.search);
const fileFromUrl = params.get('file');
if (fileFromUrl) {
  const abs = toAbsolute(fileFromUrl, null, HOME_DIR);
  lastPickerPath = parentDir(abs);
  openFile(abs).catch((e) => {
    host.toast(`Failed to open file: ${errorMessage(e)}`);
    currentPath = ''; currentPathExists = false; setText(''); markUnsaved(false); updatePathDisplay();
  });
} else if (state.draft) {
  currentPath = state.lastPath ? toAbsolute(state.lastPath, null, HOME_DIR) : '';
  currentPathExists = false;
  currentModeLanguage = currentPath ? detectLanguageFromFilename(currentPath) : null;
} else if (state.lastPath) {
  const abs = toAbsolute(state.lastPath, null, HOME_DIR);
  lastPickerPath = parentDir(abs);
  openFile(abs).catch(() => {
    currentPath = abs; currentPathExists = false; setText(''); updatePathDisplay();
  });
}

// Save state on exit
host.onBeforeExit(async () => {
  if (!await guardedNavigation(() => {})) return { cancel: true };
  return {
    lastPath: currentPath || null,
    draft: unsaved ? getText() : null,
    showLineNumbers, showLineShading,
    showSyntaxHighlight, wordWrap, theme: currentTheme,
  };
});
host.onBeforeUnload?.(() => ({ cancel: unsaved }));

// Track changes: refresh unsaved flag
// (We don't wire CM6 transactions directly since we're using bare ESM; use a lightweight observer)
const observer = new MutationObserver(() => onAnyChange());
observer.observe(cmHost, { childList:true, subtree:true, characterData:true });
}
import { createGuardedNavigation } from '/static/js/te_guarded_navigation.mjs';
import { createEditorPreferences } from '/static/js/te_file_editor_preferences.mjs';
