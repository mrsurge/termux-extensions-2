import { accountLabels, watchSuggestionMode } from '../../../src/suggestion-mode.ts';
import { setMenuChecked } from '../core/utils.ts';

export function bindSuggestionMode(client: string, menu: HTMLElement, button: HTMLElement, toggle: () => void) {
  const label = menu.ownerDocument.querySelector('#mi-copilot-account span');
  const stop = watchSuggestionMode(client, button.ownerDocument.documentElement, (active, account) => {
    if (label) label.textContent = accountLabels[account];
    setMenuChecked(menu, active);
    button.textContent = active ? 'Copilot' : 'Regular';
    button.setAttribute('aria-pressed', String(active));
    button.title = active ? 'Switch to regular suggestions' : 'Switch to Copilot suggestions';
  });
  button.addEventListener('click', toggle);
  return () => {
    stop();
    button.removeEventListener('click', toggle);
  };
}
