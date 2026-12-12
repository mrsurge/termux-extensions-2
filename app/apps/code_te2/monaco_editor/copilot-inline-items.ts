import { isUnknownArray, recordValue } from '../src/rpc/value-types.ts';

function coordinate(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < 2147483647
    ? value + 1 : null;
}

export function copilotInlineItems(value: unknown, lineNumber: number, column: number) {
  const items = recordValue(value).items;
  if (!isUnknownArray(items)) return [];
  return items.slice(0, 8).flatMap(raw => {
    const item = recordValue(raw);
    if (typeof item.insertText !== 'string' || !item.insertText || item.insertText.length > 65536) return [];
    const range = recordValue(item.range);
    const start = recordValue(range.start), end = recordValue(range.end);
    const sl = coordinate(start.line), sc = coordinate(start.character);
    const el = coordinate(end.line), ec = coordinate(end.character);
    if (item.range !== undefined && (sl !== lineNumber || el !== lineNumber ||
      sc === null || ec === null || sc > column || ec < column)) return [];
    // Do not forward server-provided Monaco commands.
    return [{ insertText: item.insertText, range: {
      startLineNumber: lineNumber, endLineNumber: lineNumber,
      startColumn: sc ?? column, endColumn: ec ?? column,
    } }];
  });
}
