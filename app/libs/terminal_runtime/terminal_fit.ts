interface TerminalGrid {
  cols: number;
  rows: number;
  resize(cols: number, rows: number): void;
}

interface TerminalFitMeasurement {
  proposeDimensions(): { cols: number; rows: number } | undefined;
}

export function fitTerminalGrid(terminal: TerminalGrid, fit: TerminalFitMeasurement | null | undefined): void {
  const size = fit?.proposeDimensions();
  if (!size || !Number.isInteger(size.cols) || !Number.isInteger(size.rows) || size.cols <= 0 || size.rows <= 0) return;
  // FitAddon.fit() clears the renderer before resizing. Let xterm own the redraw.
  if (terminal.cols !== size.cols || terminal.rows !== size.rows) terminal.resize(size.cols, size.rows);
}
