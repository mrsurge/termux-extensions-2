// The frame gets an opaque origin. Never add allow-same-origin or mount
// generated markup in the conversation DOM.
const previewPolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'";

export function attachHtmlPreviews(row: HTMLElement): void {
  row.querySelectorAll<HTMLElement>('pre > code.language-html-preview').forEach(code => {
    const pre = code.parentElement;
    const source = code.textContent ?? '';
    if (!pre || pre.dataset.htmlPreview || !source.trim() || source.length > 128_000) return;
    pre.dataset.htmlPreview = 'true';
    const card = document.createElement('section');
    card.className = 'als-html-preview';
    card.setAttribute('aria-label', 'HTML preview');
    const controls = document.createElement('div');
    controls.className = 'als-html-preview-toolbar';
    const details = document.createElement('details');
    const sourceView = document.createElement('div');
    sourceView.hidden = true;
    let frame: HTMLIFrameElement | undefined;

    function button(label: string, action: () => void): HTMLButtonElement {
      const element = document.createElement('button');
      element.type = 'button';
      element.textContent = label;
      element.addEventListener('click', action);
      controls.append(element);
      return element;
    }
    const play = button('Play preview', () => {
      if (frame) {
        frame.remove();
        frame = undefined;
        play.textContent = 'Play preview';
        delete card.dataset.running;
        expand.disabled = true;
        card.style.cssText = '';
        expand.textContent = 'Expand';
        if (document.fullscreenElement === card) void document.exitFullscreen().catch(() => {});
        return;
      }
      frame = document.createElement('iframe');
      frame.title = 'Generated HTML preview';
      frame.sandbox.add('allow-scripts');
      frame.referrerPolicy = 'no-referrer';
      frame.style.cssText = 'display:block;width:100%;height:20rem;border:0;background:white';
      frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="' +
        previewPolicy + '"><meta name="viewport" content="width=device-width, initial-scale=1">' + source;
      card.insertBefore(frame, sourceView);
      setSourceVisible(false);
      play.textContent = 'Stop';
      card.dataset.running = 'true';
      expand.disabled = false;
    });
    play.className = 'als-html-preview-play';
    const sourceButton = button('Source', () => setSourceVisible(sourceView.hidden));
    sourceButton.setAttribute('aria-pressed', 'false');
    function setSourceVisible(visible: boolean): void {
      sourceView.hidden = !visible;
      if (frame) frame.hidden = visible;
      sourceButton.setAttribute('aria-pressed', String(visible));
    }
    const expand = button('Expand', () => {
      if (card.style.position === 'fixed') {
        card.style.cssText = '';
        if (frame) frame.style.height = '20rem';
        expand.textContent = 'Expand';
      } else if (document.fullscreenElement === card) {
        void document.exitFullscreen().catch(() => {});
      } else {
        setSourceVisible(false);
        const fallback = () => {
          if (!frame || !card.isConnected) return;
          card.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#161b22;overflow:auto';
          frame.style.height = 'calc(100dvh - 4rem)';
          expand.textContent = 'Collapse';
        };
        const embeddedDesktop = window.parent !== window && !/Android/i.test(navigator.userAgent);
        if (embeddedDesktop || !document.fullscreenEnabled || !card.requestFullscreen) {
          fallback();
        } else {
          void card.requestFullscreen().catch(fallback);
        }
      }
    });
    card.addEventListener('fullscreenchange', () => {
      const full = document.fullscreenElement === card;
      card.style.background = full ? '#161b22' : '';
      if (frame) frame.style.height = full ? 'calc(100dvh - 4rem)' : '20rem';
      expand.textContent = full ? 'Collapse' : 'Expand';
    });
    expand.disabled = true;
    pre.replaceWith(card);
    sourceView.append(pre);
    card.append(controls, sourceView);
  });
}
