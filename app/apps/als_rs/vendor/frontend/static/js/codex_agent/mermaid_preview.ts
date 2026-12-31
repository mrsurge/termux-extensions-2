let nextId = 0;
let expanded: HTMLDialogElement | undefined;

export function attachMermaidPreviews(row: HTMLElement): void {
  for (const code of Array.from(row.querySelectorAll<HTMLElement>('pre > code.language-mermaid'))) {
    const pre = code.parentElement;
    const source = code.textContent ?? '';
    if (!pre || pre.dataset.mermaidPreview || !source.trim() || source.length > 32_000) continue;
    pre.dataset.mermaidPreview = 'pending';
    void renderPreview(pre, source).catch(() => { pre.dataset.mermaidPreview = 'source'; });
  }
}

async function renderPreview(pre: HTMLElement, source: string): Promise<void> {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'strict', suppressErrorRendering: true,
    flowchart: { htmlLabels: false }, maxTextSize: 32_000 });
  const id = `als-mermaid-${++nextId}`;
  const { svg } = await mermaid.render(id, source);
  if (!pre.parentElement) return;
  const card = document.createElement('figure');
  card.style.margin = '0.5em 0';
  const open = document.createElement('button');
  open.type = 'button';
  open.setAttribute('aria-label', 'Expand Mermaid diagram');
  open.style.cssText = 'display:block;width:100%;padding:0.5em;background:#161b22;cursor:zoom-in';
  const image = document.createElement('img');
  image.alt = 'Mermaid diagram';
  image.style.cssText = 'display:block;max-width:100%;max-height:18rem;margin:auto';
  image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  open.append(image);
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'View Mermaid source';
  details.append(summary);
  pre.replaceWith(card);
  details.append(pre);
  card.append(open, details);
  open.addEventListener('click', () => {
    void expandDiagram(svg).catch(() => { details.open = true; });
  });
}

async function expandDiagram(svg: string): Promise<void> {
  const [{ configure, enhanceMermaidDiagrams, cleanupMermaidEnhancements }, { default: css }, { default: svgPanZoom }] =
    await Promise.all([import('@mostlylucid/mermaid-enhancements/min'), import('@mostlylucid/mermaid-enhancements/styles.css'),
      import('svg-pan-zoom')]);
  if (expanded) return;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'Mermaid diagram');
  dialog.className = 'als-mermaid-expanded';
  dialog.style.cssText = 'position:fixed;inset:0;margin:0;width:100dvw;height:100dvh;max-width:none;max-height:none;box-sizing:border-box;background:#161b22;color:#e6edf3;grid-template-rows:auto minmax(0,1fr);overflow:hidden';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close diagram';
  close.addEventListener('click', () => dialog.close());
  const diagram = document.createElement('div');
  diagram.className = 'mermaid';
  diagram.dataset.processed = 'true';
  diagram.style.touchAction = 'none';
  diagram.innerHTML = svg;
  const element = diagram.querySelector('svg');
  let panZoom: ReturnType<typeof svgPanZoom> | undefined;
  if (element) {
    element.setAttribute('height', '100%');
    let distance = 0;
    const pinch = (event: TouchEvent) => {
      if (event.touches.length !== 2) { distance = 0; return; }
      const [a, b] = [event.touches[0], event.touches[1]];
      const next = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
      const matrix = element.getScreenCTM();
      if (event.type === 'touchmove' && distance && next && matrix) {
        const point = element.createSVGPoint();
        point.x = (a.clientX + b.clientX) / 2;
        point.y = (a.clientY + b.clientY) / 2;
        panZoom?.zoomAtPointBy(next / distance, point.matrixTransform(matrix.inverse()));
      }
      distance = next;
    };
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) {
      diagram.addEventListener(type, pinch, { capture: true, passive: false });
    }
  }
  const styles = document.createElement('style');
  styles.textContent = css + `
    .als-mermaid-expanded[open] { display: grid; }
    .als-mermaid-expanded .mermaid-wrapper,
    .als-mermaid-expanded .mermaid {
      box-sizing: border-box; width: 100%; height: 100%; min-width: 0; min-height: 0;
      padding: 0; margin: 0; overflow: hidden; background: transparent;
    }
    .als-mermaid-expanded .mermaid svg {
      width: 100% !important; height: 100% !important; min-height: 0;
      max-width: none !important; max-height: none !important; display: block;
    }
  `;
  dialog.append(styles, close, diagram);
  document.body.append(dialog);
  expanded = dialog;
  let refit = 0;
  let width = 0;
  let height = 0;
  const observer = new ResizeObserver(([entry]) => {
    if (!entry || !dialog.open) return;
    const next = entry.contentRect;
    if (!next.width || !next.height || (width === next.width && height === next.height)) return;
    width = next.width;
    height = next.height;
    cancelAnimationFrame(refit);
    refit = requestAnimationFrame(() => {
      if (!dialog.open || !element) return;
      if (panZoom) panZoom.resize().fit().center();
      else {
        enhanceMermaidDiagrams();
        panZoom = svgPanZoom(element);
      }
    });
  });
  dialog.addEventListener('close', () => {
    observer.disconnect();
    cancelAnimationFrame(refit);
    if (expanded === dialog) {
      cleanupMermaidEnhancements();
      expanded = undefined;
    }
    dialog.remove();
  }, { once: true });
  dialog.showModal();
  configure({ controls: { fullscreen: false, export: false, zoomIn: false, zoomOut: false, reset: false } });
  observer.observe(diagram);
}
