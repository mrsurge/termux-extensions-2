// Presentation-only policy: never change the persisted relative-number choice.
export function withDiffLineNumbers(options: Record<string, unknown>): Record<string, unknown> {
  return options.lineNumbers === 'relative' ? { ...options, lineNumbers: 'on' } : { ...options };
}

// Only the parent can translate the preference into its two-column renderer.
export function routeDiffLineNumbers(
  diff: { updateOptions?(options: Record<string, unknown>): void },
  options: Record<string, unknown>,
): Record<string, unknown> {
  const { lineNumbers, ...childOptions } = withDiffLineNumbers(options);
  if (lineNumbers !== undefined) diff.updateOptions?.({ lineNumbers });
  return childOptions;
}
