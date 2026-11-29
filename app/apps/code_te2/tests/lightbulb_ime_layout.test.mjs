import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { imeLightbulbGuard, preserveImeActionList, patchLightbulbImeLayout } from '../../../../scripts/monaco_lightbulb_ime.mjs';

test('focused Android bulb menu survives both stages of a keyboard resize only', () => {
  const win = new Window(), doc = win.document;
  try {
    doc.body.innerHTML = '<main><textarea class="inputarea android-ime-input"></textarea><div class="action-widget"><div tabindex="0"></div></div></main><aside></aside>';
    const owner = doc.querySelector('main'), input = doc.querySelector('textarea');
    input.focus();
    assert.equal(imeLightbulbGuard(owner, false, 0), null);
    assert.equal(imeLightbulbGuard(doc.querySelector('aside'), true, 0), null);
    const guard = imeLightbulbGuard(owner, true, 0);
    doc.querySelector('[tabindex]').focus();
    const check = (w, h, nextW, nextH, time) => preserveImeActionList(guard,
      {width:w, height:h}, {width:nextW, height:nextH}, time);
    assert.ok(check(527,445,527,788,123));
    assert.ok(check(527,788,527,799,250));
    assert.equal(check(527,445,800,445,123), false);
    assert.equal(check(527,445,527,788,1000), false);
    input.focus();
    assert.equal(check(527,445,527,788,123), false);
    input.classList.remove('android-ime-input');
    assert.equal(imeLightbulbGuard(owner, true, 0), null);
  } finally { win.close(); }
});

test('bootstrap patch matches the shipped Monaco controller and retains layout dismissal fallback', () => {
  const source = readFileSync(new URL('../../../static/vendor/monaco-editor-core/esm/vs/editor/contrib/codeAction/browser/codeActionController.js', import.meta.url), 'utf8');
  const patched = patchLightbulbImeLayout(source);
  assert.match(patched, /if \(!preserveImeActionList[^\n]+\n\s*this\._actionWidgetService\.hide\(\)/);
  assert.match(patched, /fromQuickFixHover: _trigger\.triggerAction === CodeActionTriggerSource\.QuickFixHover/);
  assert.match(patched, /imeLightbulbGuard\(editorDom, options\.fromLightbulb \|\| options\.fromQuickFixHover,/);
});
