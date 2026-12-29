// Subset of the Seti font from VS Code's theme-seti. Keep this map in
// sync with seti-subset.woff2. Families outside the subset use the SVG path.
const SETI_GLYPHS = Object.freeze({
  "R": 0xE001,
  "asm": 0xE004,
  "bsl": 0xE00A,
  "c": 0xE00C,
  "c-sharp": 0xE00B,
  "cake": 0xE00D,
  "cake_php": 0xE00E,
  "clojure": 0xE013,
  "coffee": 0xE016,
  "coldfusion": 0xE018,
  "cpp": 0xE01A,
  "crystal": 0xE01B,
  "crystal_embedded": 0xE01C,
  "d": 0xE020,
  "dart": 0xE021,
  "ejs": 0xE027,
  "elixir": 0xE028,
  "elixir_script": 0xE029,
  "elm": 0xE02A,
  "f-sharp": 0xE02E,
  "go": 0xE039,
  "go2": 0xE03A,
  "grails": 0xE03D,
  "graphql": 0xE03E,
  "haml": 0xE042,
  "haskell": 0xE044,
  "haxe": 0xE045,
  "html": 0xE048,
  "html_erb": 0xE049,
  "jade": 0xE04F,
  "java": 0xE050,
  "javascript": 0xE051,
  "jinja": 0xE053,
  "julia": 0xE056,
  "kotlin": 0xE058,
  "liquid": 0xE05B,
  "livescript": 0xE05C,
  "lua": 0xE05E,
  "mdo": 0xE062,
  "mustache": 0xE063,
  "nunjucks": 0xE069,
  "ocaml": 0xE06A,
  "odata": 0xE06B,
  "pddl": 0xE06C,
  "perl": 0xE06E,
  "php": 0xE070,
  "prolog": 0xE077,
  "pug": 0xE078,
  "python": 0xE07B,
  "react": 0xE07D,
  "reasonml": 0xE07E,
  "rust": 0xE082,
  "scala": 0xE086,
  "slim": 0xE08A,
  "smarty": 0xE08B,
  "swift": 0xE092,
  "twig": 0xE098,
  "typescript": 0xE099,
  "vala": 0xE09A,
  "vue": 0xE09D,
  "wat": 0xE09F,
  "xml": 0xE0A5,
});
const setiDocuments = new WeakSet();

function ensureSetiFont(doc) {
  if (setiDocuments.has(doc)) return;
  const style = doc.createElement('style');
  style.textContent = `@font-face {
    font-family: TE2 Seti;
    src: url("/static/vendor/seti-icons/seti-subset.woff2?v=2") format("woff2");
  }`;
  (doc.head || doc.documentElement).appendChild(style);
  setiDocuments.add(doc);
}
// Complete existing Seti filename rules, without its SVG-inventory loader.
let definitionsPromise;
const iconRequests = new Map();
const LOGO_FAMILIES = new Set(['rust', 'javascript', 'typescript', 'python']);

function loadDefinitions() {
  return definitionsPromise ||= fetch('/static/vendor/seti-icons/definitions.json')
    .then(async response => {
      if (!response.ok) throw new Error('File icon mappings unavailable');
      return response.json();
    });
}

async function classifyFileName(fileName) {
  const defs = await loadDefinitions();
  if (!fileName) return defs.default?.[0] || 'default';
  if (Object.hasOwn(defs.files || {}, fileName)) return defs.files[fileName][0];
  let extension = fileName.slice(fileName.indexOf('.'));
  while (extension !== '') {
    const lookup = extension.toLowerCase() === '.mjs' ? '.js' : extension;
    if (Object.hasOwn(defs.extensions || {}, lookup)) return defs.extensions[lookup][0];
    extension = extension.slice(1);
    extension = extension.slice(extension.indexOf('.'));
  }
  for (const [partial, details] of defs.partials || []) {
    if (fileName.includes(partial)) return details[0];
  }
  return defs.default?.[0] || 'default';
}

function loadFamilySvg(family) {
  if (!/^[A-Za-z0-9_-]+$/.test(family) || !Object.hasOwn(FILE_TYPE_CODICONS, family)) return Promise.resolve(null);
  if (!iconRequests.has(family)) {
    iconRequests.set(family, (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(`/static/vendor/seti-icons/individual/${family}.svg`, { signal: controller.signal });
        if (!response.ok || Number(response.headers.get('content-length')) > 65536) return null;
        const reader = response.body?.getReader();
        if (!reader) return null;
        const chunks = []; let size = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 65536) { await reader.cancel(); return null; }
          chunks.push(value);
        }
        const bytes = new Uint8Array(size); let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const svg = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return svg.trimStart().startsWith('<svg ') ? svg : null;
      } catch { return null; }
      finally { clearTimeout(timer); }
    })());
  }
  return iconRequests.get(family);
}

// One presentation-provider seam. Classification stays shared with the Explorer;
// provider selection/preferences are intentionally not implemented by this trial.
const FILE_TYPE_CODICONS = {
  default: 'file', ignored: 'file', python: 'python', ruby: 'ruby',
  markdown: 'markdown', rmd: 'markdown', json: 'json',
  shell: 'terminal-bash', powershell: 'terminal-powershell', windows: 'terminal-cmd',
  audio: 'file-media', video: 'file-media', image: 'file-media', svg: 'file-media',
  favicon: 'file-media', illustrator: 'file-media', photoshop: 'file-media',
  zip: 'file-zip', wasm: 'file-binary', db: 'database', csv: 'table', xls: 'table',
  css: 'symbol-color', less: 'symbol-color', sass: 'symbol-color', stylus: 'symbol-color',
  config: 'settings-gear', tsconfig: 'settings-gear', yml: 'settings-gear',
  eslint: 'settings-gear', stylelint: 'settings-gear', babel: 'settings-gear',
  npm: 'package', npm_ignored: 'package', yarn: 'package', bower: 'package',
  docker: 'package', lock: 'lock', pdf: 'file-pdf', git: 'source-control',
  license: 'file-text', word: 'file-text', tex: 'file-text', argdown: 'file-text',
  info: 'info', todo: 'checklist', clock: 'clock', font: 'file-text',
  // Codicons has no language-logo glyph for these classifier families. Keep
  // every known family explicit rather than silently treating it as unknown.
  R: 'file-code', asm: 'file-code', bsl: 'file-code', c: 'file-code',
  'c-sharp': 'file-code', cake: 'file-code', cake_php: 'file-code',
  clojure: 'file-code', coffee: 'file-code', coldfusion: 'file-code',
  crystal: 'file-code', crystal_embedded: 'file-code', cpp: 'file-code',
  d: 'file-code', dart: 'file-code', ejs: 'file-code', elixir: 'file-code',
  elixir_script: 'file-code', elm: 'file-code', 'f-sharp': 'file-code',
  go: 'file-code', go2: 'file-code', grails: 'file-code', graphql: 'file-code',
  haml: 'file-code', haskell: 'file-code', haxe: 'file-code', hex: 'file-binary',
  html: 'file-code', html_erb: 'file-code', jade: 'file-code', java: 'file-code',
  javascript: 'file-code', jinja: 'file-code', julia: 'file-code',
  kotlin: 'file-code', liquid: 'file-code', livescript: 'file-code', lua: 'file-code',
  mdo: 'file-code', mustache: 'file-code', nunjucks: 'file-code', ocaml: 'file-code',
  odata: 'file-code', pddl: 'file-code', perl: 'file-code', php: 'file-code',
  prolog: 'file-code', pug: 'file-code', react: 'file-code', reasonml: 'file-code',
  rust: 'file-code', scala: 'file-code', slim: 'file-code', smarty: 'file-code',
  swift: 'file-code', twig: 'file-code', typescript: 'file-code', vala: 'file-code',
  vue: 'file-code', wat: 'file-code', xml: 'file-code',
  'code-climate': 'settings-gear', 'code-search': 'search',
  ethereum: 'package', firebase: 'cloud', firefox: 'browser', gradle: 'tools',
  grunt: 'tools', gulp: 'tools', happenings: 'calendar', heroku: 'cloud',
  ionic: 'package', jenkins: 'tools', karma: 'beaker', makefile: 'tools',
  maven: 'tools', plan: 'file-text', platformio: 'circuit-board', puppet: 'tools',
  rollup: 'tools', salesforce: 'cloud', sbt: 'tools', spring: 'package',
  sublime: 'settings-gear', terraform: 'cloud', webpack: 'tools', wgt: 'package',
};

export function ensureLoaded() { return loadDefinitions(); }

export async function getIcon(fileName) {
  const name = String(fileName || '').split(/[\\/]/).pop();
  const iconName = /\.(?:mjs|cjs|js|jsx)$/i.test(name) ? 'javascript'
    : /\.(?:py|pyc|pyi|ipynb|pyx|pxd|pxi)$/i.test(name) ? 'python'
    : /\.(?:ts|tsx|mts|cts)$/i.test(name) ? 'typescript'
    : await classifyFileName(name);
  const codicon = /\.(txt|log)$/i.test(name) ? 'file-text'
    : FILE_TYPE_CODICONS[iconName] || 'file-code';
  const color = 'var(--te-file-icon-color, #8293a8)';
  if (LOGO_FAMILIES.has(iconName) || codicon === 'file-code') {
    if (Object.hasOwn(SETI_GLYPHS, iconName)) {
      return { iconName, glyph: SETI_GLYPHS[iconName], color };
    }
    const svg = await loadFamilySvg(iconName);
    if (svg) return { iconName, svg, color };
  }
  return { iconName, codicon, color };
}

// Callers own connected/recycled-element fences. Preserve their sizing classes.
export function renderIcon(element, icon) {
  if (!icon) return false;
  if (icon.codicon && /^[a-z0-9-]+$/.test(icon.codicon)) {
    element.replaceChildren();
    for (const name of [...element.classList]) {
      if (name === 'codicon' || name.startsWith('codicon-')) element.classList.remove(name);
    }
    element.classList.add('codicon', `codicon-${icon.codicon}`);
    element.classList.remove('te-file-language-icon');
  } else if (icon.glyph && icon.glyph === SETI_GLYPHS[icon.iconName]) {
    for (const name of [...element.classList]) {
      if (name === 'codicon' || name.startsWith('codicon-')) element.classList.remove(name);
    }
    ensureSetiFont(element.ownerDocument);
    const glyph = element.ownerDocument.createElement('span');
    glyph.setAttribute('aria-hidden', 'true');
    glyph.style.cssText = 'display:flex;width:100%;height:100%;align-items:center;justify-content:center;font:26px/1 "TE2 Seti";white-space:nowrap';
    glyph.textContent = String.fromCodePoint(icon.glyph);
    element.replaceChildren(glyph);
    element.classList.add('te-file-language-icon');
  } else if (icon.svg) {
    // Fixed vendored assets only: mask ignores source colors like ALS does.
    for (const name of [...element.classList]) {
      if (name === 'codicon' || name.startsWith('codicon-')) element.classList.remove(name);
    }
    const mask = element.ownerDocument.createElement('span');
    const svg = icon.svg.includes('xmlns=') ? icon.svg
      : icon.svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    mask.style.cssText = 'display:block;width:100%;height:100%;background-color:currentColor;';
    mask.style.mask = `${url} center / contain no-repeat`;
    mask.style.webkitMask = `${url} center / contain no-repeat`;
    element.replaceChildren(mask);
    element.classList.add('te-file-language-icon');
  } else return false;
  element.style.color = icon.color || '';
  return true;
}
