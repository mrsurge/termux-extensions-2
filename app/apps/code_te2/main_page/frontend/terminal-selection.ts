/** Recovery never implicitly spawns a PTY. Retained output remains selectable. */
export function recoveryTarget(
  shells: readonly { id: string; status?: string | null; task?: boolean }[],
  desired: string | null, previous: string | null, active: string | null,
): string | null {
  const live = shells.filter(shell => shell.status === 'live');
  if (shells.some(shell => shell.id === desired &&
      (shell.status === 'live' || (shell.task && shell.status === 'exited')))) return desired;
  for (const id of [previous, active]) {
    if (id && live.some(shell => shell.id === id)) return id;
  }
  return live[0]?.id ?? shells.find(shell => shell.task && shell.status === 'exited')?.id ?? null;
}
