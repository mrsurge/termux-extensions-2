import { watchSuggestionMode } from '../../../src/suggestion-mode.ts';
import { setMenuChecked } from '../core/utils.ts';

export function bindSuggestionMode(client: string, menu: HTMLElement, button: HTMLElement, toggle: () => void) {
  const stop = watchSuggestionMode(client, button.ownerDocument.documentElement, active => {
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
