import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { suggestionIndicator, suggestionPreferences } from '../src/suggestion-mode.ts';
import { bindSuggestionMode } from '../main_page/frontend/ui/suggestion-mode.ts';

test('suggestion choices survive refresh per client and editor, and forgetting clears both', t => {
  const win = new Window();
  globalThis.window = win;
  t.after(() => { delete globalThis.window; win.close(); });
  const main = suggestionPreferences('one');
  const second = suggestionPreferences('one', 'secondary');
  const other = suggestionPreferences('two');
  assert.equal(main.remember(), true);
  assert.equal(main.wantsCopilot(), false);
  main.save(true);
  assert.equal(suggestionPreferences('one', 'primary').wantsCopilot(), true);
  assert.equal(second.wantsCopilot(), false);
  assert.equal(other.wantsCopilot(), false);
  second.save(true);
  main.save(false);
  assert.equal(main.wantsCopilot(), false);
  assert.equal(suggestionPreferences('one', 'secondary').wantsCopilot(), true);
  main.save(true);
  other.save(true);
  main.setRemember(false);
  assert.equal(second.remember(), false);
  second.save(true);
  main.setRemember(true);
  assert.equal(main.wantsCopilot(), false);
  assert.equal(second.wantsCopilot(), false);
  assert.equal(other.wantsCopilot(), true);
});

test('status click waits for editor confirmation and menu follows focus and fallback', async t => {
  const win = new Window();
  globalThis.MutationObserver = win.MutationObserver;
  t.after(() => { delete globalThis.MutationObserver; });
  const doc = win.document;
  const menu = doc.createElement('div'), button = doc.createElement('button');
  doc.body.innerHTML = '<div id="mi-copilot-account"><span></span></div>';
  const label = doc.querySelector('#mi-copilot-account span');
  let requests = 0;
  const stop = bindSuggestionMode('test', menu, button, () => requests++);
  const main = suggestionIndicator('test'), second = suggestionIndicator('test', 'secondary');
  t.after(() => { stop(); main.dispose(); second.dispose(); win.close(); });
  const check = async active => {
    await t.waitFor(() => assert.equal(button.textContent, active ? 'Copilot' : 'Regular'));
    assert.equal(button.getAttribute('aria-pressed'), String(active));
    assert.equal(menu.getAttribute('aria-checked'), String(active));
    assert.equal(menu.classList.contains('fe-menu-item-checked'), active);
  };
  button.click();
  assert.equal(requests, 1);
  await check(false);
  assert.equal(label.textContent, 'GitHub Copilot Account…');
  for (const [account, expected] of [['checking', 'Checking'], ['unavailable', 'GitHub Copilot Unavailable'],
      ['missing', 'Install'], ['signed-out', 'Sign In'], ['authorized', 'Sign Out']]) {
    main.account(account);
    await t.waitFor(() => assert.ok(label.textContent.startsWith(expected)));
    await check(false);
  }
  main.update(true);
  await check(true);
  doc.documentElement.dataset.te2ActiveArea = 'secondary';
  await check(false);
  assert.equal(label.textContent, 'GitHub Copilot Account…');
  second.update(true);
  await check(true);
  second.update(false);
  await check(false);
  doc.documentElement.dataset.te2MobileEditorOwner = 'primary';
  await check(true);
  assert.equal(label.textContent, 'Sign Out of GitHub Copilot…');
});
