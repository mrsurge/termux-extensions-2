// Emitted into Monaco's controller module. Multiple editor instances may
// share one action-widget service and independently report layout changes.
export function imeLightbulbGuard(owner, fromImeHandoff, now) {
  const input = owner?.ownerDocument.activeElement;
  if (!fromImeHandoff || !input?.matches('textarea.inputarea.android-ime-input') || !owner.contains(input)) return null;
  return { owner, until: now + 750 };
}

export function preserveImeActionList(guard, before, after, now) {
  if (!guard || now > guard.until || before.width !== after.width || before.height === after.height) return false;
  const widget = guard.owner.ownerDocument.activeElement?.closest('.action-widget');
  return !!widget && guard.owner.contains(widget);
}

export function patchLightbulbImeLayout(source) {
  function replaceOnce(needle, replacement) {
    if (source.split(needle).length !== 2) throw new Error('Unexpected Monaco code-action source: ' + needle);
    source = source.replace(needle, () => replacement);
  }
  replaceOnce('this._register(this._editor.onDidLayoutChange(() => this._actionWidgetService.hide()));',
    `let lastLayout = this._editor.getLayoutInfo();
        this._register(this._editor.onDidLayoutChange(layout => {
            const previous = lastLayout;
            lastLayout = layout;
            if (!preserveImeActionList(imeActionLists.get(this._actionWidgetService), previous, layout, performance.now())) {
                this._actionWidgetService.hide();
            }
        }));`);
  replaceOnce('return this.showCodeActionList(actions, at, { includeDisabledActions: false, fromLightbulb: false });',
    'return this.showCodeActionList(actions, at, { includeDisabledActions: false, fromLightbulb: false, fromQuickFixHover: _trigger.triggerAction === CodeActionTriggerSource.QuickFixHover });');
  replaceOnce('const anchor = Position.isIPosition(at)', 'const imeGuard = imeLightbulbGuard(editorDom, options.fromLightbulb || options.fromQuickFixHover, performance.now());\n        const anchor = Position.isIPosition(at)');
  replaceOnce("this._actionWidgetService.show('codeActionWidget'", "if (imeGuard) imeActionLists.set(this._actionWidgetService, imeGuard);\n        else imeActionLists.delete(this._actionWidgetService);\n        this._actionWidgetService.show('codeActionWidget'");
  replaceOnce('onHide: (didCancel) => {', 'onHide: (didCancel) => {\n                if (imeGuard && imeActionLists.get(this._actionWidgetService) === imeGuard) imeActionLists.delete(this._actionWidgetService);');
  return `const imeActionLists = new WeakMap();\n${imeLightbulbGuard}\n${preserveImeActionList}\n${source}`;
}
