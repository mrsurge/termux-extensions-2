// Consume only CPR requests, preserving ordinary input and other DSR replies.
// Old workers omit the checkpoint flag and keep frontend reporting.
export interface CursorTerminal {
  parser?: {
    registerCsiHandler(id: { prefix?: string; final: string }, handler: (params: (number | number[])[]) => boolean): unknown;
  };
  setCursorReportOwner?(enabled: boolean): void;
}

const owners = new WeakMap<CursorTerminal, boolean>();
export function setCursorReportOwner(term: CursorTerminal, enabled: boolean): void {
  if (term.setCursorReportOwner) {
    term.setCursorReportOwner(enabled);
    return;
  }
  if (!owners.has(term) && term.parser) {
    const consume = (params: (number | number[])[]) => owners.get(term) === true && params[0] === 6;
    term.parser.registerCsiHandler({ final: 'n' }, consume);
    term.parser.registerCsiHandler({ prefix: '?', final: 'n' }, consume);
  }
  owners.set(term, enabled);
}
