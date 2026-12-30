// Keep one previous viewport per viewer. The broker's xterm owns all history.
// A run contains row, column, packed colors/flags, extended style, width and
// text. An array around a string denotes one combined Unicode cell.
export class Projection {
  sequence = 0;
  offset = 0;
  previous = [];
  wraps = [];
  key = '';
  meta = '';
  project(term, force = false) {
    const { cols, rows } = term;
    const buffer = term.buffer.active;
    const alt = buffer.type === 'alternate';
    this.offset = alt ? 0 : Math.min(buffer.baseY, Math.max(0, this.offset));
    const top = buffer.baseY - this.offset;
    const key = [cols, rows, alt].join('/');
    const full = force || key !== this.key;
    if (full) {
      this.previous = [];
      this.wraps = [];
      this.key = key;
    }
    const runs = [], wraps = [];
    const cell = buffer.getNullCell();
    for (let y = 0; y < rows; y++) {
      const line = buffer.getLine(top + y);
      if (!line) continue;
      if (this.wraps[y] !== line.isWrapped) {
        this.wraps[y] = line.isWrapped;
        wraps.push([y, line.isWrapped]);
      }
      const row = this.previous[y] ??= [];
      let run;
      for (let x = 0; x < cols; x++) {
        line.getCell(x, cell);
        const { content, fg, bg } = cell;
        const ext = cell.hasExtendedAttrs() ? cell.extended.ext : 0;
        const combined = cell.isCombined() ? cell.getChars() : '';
        const old = row[x];
        if (old && old[0] === content && old[1] === fg && old[2] === bg &&
            old[3] === ext && old[4] === combined) {
          run = undefined;
          continue;
        }
        row[x] = [content, fg, bg, ext, combined];
        const width = cell.getWidth();
        if (full && !fg && !bg && !ext && width === 1 && !cell.getChars()) {
          run = undefined;
          continue;
        }
        const char = cell.getChars() || '\0';
        if (!combined && run && run[2] === fg && run[3] === bg &&
            run[4] === ext && run[5] === width) {
          run[6] += char;
        } else {
          run = [y, x, fg, bg, ext, width, combined ? [combined] : char];
          runs.push(run);
          if (combined) run = undefined;
        }
      }
    }
    const {coreService, coreMouseService} = term._core;
    const dec = coreService.decPrivateModes;
    const metadata = {
      x: buffer.cursorX, y: buffer.cursorY, alt, offset: this.offset, top,
      hidden: coreService.isCursorHidden || this.offset > 0,
      mouse: coreMouseService.activeProtocol, encoding: coreMouseService.activeEncoding,
      modes: [dec.applicationCursorKeys, dec.applicationKeypad, dec.bracketedPasteMode, dec.sendFocus]
    };
    const meta = JSON.stringify(metadata);
    if (!full && !runs.length && !wraps.length && this.meta === meta) return;
    this.meta = meta;
    return {type:'cells', cols, rows, full, runs, wraps, ...metadata,
      base:this.sequence, sequence:++this.sequence};
  }
}
