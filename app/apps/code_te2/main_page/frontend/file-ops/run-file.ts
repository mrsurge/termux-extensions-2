import { isUnknownArray } from '../../../src/rpc/value-types.ts';
interface RunFileResponse extends Record<string, unknown> {
  ok?: boolean;
  error?: string;
  data?: Record<string, unknown>;
}

interface RunFileControllerDeps {
  getActiveProjectPath: () => string | null;
  getCurrentPath: () => string | null;
  requestBackendRunActiveFile: (payload: Record<string, unknown>) => Promise<unknown>;
  requestBackendRunProfileState: (payload: Record<string, unknown>) => Promise<unknown>;
  requestBackendRunProfileStop: (payload: Record<string, unknown>) => Promise<unknown>;
  setRunButtonState: (state: RunButtonState) => void;
  toast: (msg: string) => void;
}

interface RunButtonState {
  disabled: boolean;
  busy: boolean;
  runningProfiles: RunProfileCandidate[];
}

interface RunProfileState {
  projectPath: string;
  path: string;
  matched: boolean;
  running: boolean;
  profileId: string;
  candidates: RunProfileCandidate[];
  runningProfiles: RunProfileCandidate[];
}

interface RunProfileCandidate {
  profileId: string;
  runner: string;
  entry: string;
  shellId: string;
  ownsActiveFile: boolean;
  running: boolean;
}

interface RunIntent extends Record<string, unknown> {
  profileId?: string;
  runCurrentFile?: true;
}

interface RunSelection {
  kind: 'profile' | 'currentFile';
  profileId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !isUnknownArray(value);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (isRecord(error) && typeof error.message === 'string') return error.message;
  return 'Failed to run file';
}

function asRunFileResponse(value: unknown): RunFileResponse {
  return isRecord(value) ? value : {};
}

function runProfileCandidates(value: unknown): RunProfileCandidate[] {
  if (!isUnknownArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item) || typeof item.profileId !== 'string' || !item.profileId) {
      return [];
    }
    return [{
      profileId: item.profileId,
      runner: typeof item.runner === 'string' ? item.runner : '',
      entry: typeof item.entry === 'string' ? item.entry : '',
      shellId: typeof item.shellId === 'string' ? item.shellId : '',
      ownsActiveFile: item.ownsActiveFile === true,
      running: item.running === true,
    }];
  });
}

function resultMessage(payload: RunFileResponse): string {
  const data = asRunFileResponse(payload.data);
  if (typeof data.message === 'string' && data.message) return data.message;
  if (data.action === 'pagePreview') {
    const url = typeof data.url === 'string' ? data.url : 'http://127.0.0.1:3000/';
    return `Page Preview opened ${url}`;
  }
  if (data.action === 'terminal') return 'Running active file in terminal';
  return 'Play dispatched';
}

export function createRunFileController(deps: RunFileControllerDeps) {
  let state: RunProfileState = {
    projectPath: '',
    path: '',
    matched: false,
    running: false,
    profileId: '',
    candidates: [],
    runningProfiles: [],
  };
  let busy = false;
  let refreshSequence = 0;

  function render(): void {
    const path = deps.getCurrentPath() || '';
    deps.setRunButtonState({
      disabled: !path || busy,
      busy,
      runningProfiles: state.runningProfiles,
    });
  }

  function applyProjection(value: unknown): void {
    const data = asRunFileResponse(value);
    state = {
      projectPath: typeof data.projectPath === 'string' ? data.projectPath : '',
      path: typeof data.path === 'string' ? data.path : '',
      matched: data.matched === true,
      running: data.running === true,
      profileId: typeof data.profileId === 'string' ? data.profileId : '',
      candidates: runProfileCandidates(data.candidates),
      runningProfiles: runProfileCandidates(data.runningProfiles),
    };
    render();
  }

  async function refreshState(options: { quiet?: boolean } = {}): Promise<void> {
    const path = deps.getCurrentPath() || '';
    const sequence = ++refreshSequence;
    try {
      const response = asRunFileResponse(
        await deps.requestBackendRunProfileState(path ? { path } : {}),
      );
      if (sequence !== refreshSequence || path !== (deps.getCurrentPath() || '')) return;
      const data = asRunFileResponse(response.data);
      applyProjection(data);
      if (response.ok === false && !options.quiet) {
        deps.toast(response.error || 'Failed to inspect run profile');
      }
    } catch (error) {
      if (sequence !== refreshSequence || path !== (deps.getCurrentPath() || '')) return;
      state = {
        projectPath: '',
        path,
        matched: false,
        running: false,
        profileId: '',
        candidates: [],
        runningProfiles: [],
      };
      if (!options.quiet) deps.toast(errorMessage(error));
    } finally {
      if (sequence === refreshSequence) {
        render();
      }
    }
  }

  async function requestRun(payload: Record<string, unknown>): Promise<RunFileResponse> {
    // Run always enters the host-owned save/confirmation flow through its RPC lane.
    const response = await deps.requestBackendRunActiveFile(payload);
    return asRunFileResponse(response);
  }

  async function confirmDraftSave(data: Record<string, unknown>): Promise<{
    confirmed: boolean;
    suppressWarning: boolean;
    confirmationKey: string;
  }> {
    const profileId = typeof data.profileId === 'string' ? data.profileId : '';
    const confirmationKey = typeof data.confirmationKey === 'string'
      ? data.confirmationKey
      : '';
    const result = await window.teUI.dialog.open({
      kind: 'confirm',
      title: 'Run and save drafts',
      message: typeof data.message === 'string'
        ? data.message
        : 'Save drafts before running?',
      detail: typeof data.detail === 'string' ? data.detail : '',
      severity: 'warning',
      fields: [{
        key: 'suppressWarning',
        kind: 'checkbox',
        label: profileId
          ? 'Don’t show this warning for this run profile again'
          : 'Don’t show this warning for files without a run profile again',
        value: false,
      }],
      actions: [
        { id: 'cancel', label: 'Cancel', role: 'cancel', validate: false },
        { id: 'run', label: 'Save and Run', role: 'accept', primary: true },
      ],
      defaultAction: 'run',
      cancelAction: 'cancel',
    });
    return {
      confirmed: result.status === 'accepted' && result.action === 'run',
      suppressWarning: result.values.suppressWarning === true,
      confirmationKey,
    };
  }

  async function chooseRunSelection(
    data: Record<string, unknown>,
  ): Promise<RunSelection | null> {
    const candidates = runProfileCandidates(data.candidates)
      .filter((candidate) => !candidate.running);
    const includeRunCurrentFile = data.includeRunCurrentFile === true;
    const options: Array<{ value: RunSelection; label: string }> = candidates.map(
      (candidate) => {
        const detail = [candidate.runner, candidate.entry].filter(Boolean).join(' · ');
        return {
          value: {
            kind: 'profile',
            profileId: candidate.profileId,
          },
          label: `Run ${candidate.profileId}${
            detail ? ` · ${detail}` : ''
          }`,
        };
      },
    );
    if (includeRunCurrentFile) {
      options.push({
        value: { kind: 'currentFile' },
        label: 'Run current file',
      });
    }
    if (!options.length) {
      deps.toast('No Run Profiles are available');
      return null;
    }
    const result = await window.teUI.dialog.open({
      kind: 'form',
      title: 'Run Profile',
      message: typeof data.message === 'string'
        ? data.message
        : 'Choose what to run',
      fields: [{
        key: 'selection',
        kind: 'select',
        label: 'Action',
        value: options[0].value,
        options,
      }],
      actions: [
        { id: 'cancel', label: 'Cancel', role: 'cancel', validate: false },
        { id: 'continue', label: 'Continue', role: 'accept', primary: true },
      ],
      defaultAction: 'continue',
      cancelAction: 'cancel',
    });
    if (result.status !== 'accepted' || result.action !== 'continue') return null;
    const selection = result.values.selection;
    if (!isRecord(selection)) return null;
    if (selection.kind === 'currentFile') return { kind: 'currentFile' };
    if (selection.kind !== 'profile' || typeof selection.profileId !== 'string') {
      return null;
    }
    return {
      kind: 'profile',
      profileId: selection.profileId,
    };
  }

  async function chooseStopSelection(
    candidates: RunProfileCandidate[],
  ): Promise<RunProfileCandidate | null> {
    const options = candidates.map((candidate) => ({
      value: candidate.profileId,
      label: `Stop ${candidate.profileId}${candidate.runner ? ` · ${candidate.runner}` : ''}`,
    }));
    if (!options.length) return null;
    const result = await window.teUI.dialog.open({
      kind: 'form',
      title: 'Stop Run Profile',
      message: 'Choose which running profile to stop',
      fields: [{
        key: 'profileId',
        kind: 'select',
        label: 'Running profile',
        value: options[0].value,
        options,
      }],
      actions: [
        { id: 'cancel', label: 'Cancel', role: 'cancel', validate: false },
        { id: 'stop', label: 'Stop', role: 'accept', primary: true },
      ],
      defaultAction: 'stop',
      cancelAction: 'cancel',
    });
    if (result.status !== 'accepted' || result.action !== 'stop') return null;
    const profileId = typeof result.values.profileId === 'string'
      ? result.values.profileId
      : '';
    return candidates.find((candidate) => candidate.profileId === profileId) || null;
  }

  function handleRunResult(response: RunFileResponse): void {
    const isWrapped = Object.prototype.hasOwnProperty.call(response, 'ok');
    if (isWrapped && response.ok === false) {
      deps.toast(response.error || 'Failed to run file');
      return;
    }
    const data = asRunFileResponse(response.data);
    if (data.action === 'taskTerminal' && typeof data.shell_id === 'string'
        && data.project_path === deps.getActiveProjectPath()) {
      window.dispatchEvent(new CustomEvent('code-te2:terminal-open', {detail:{shell_id:data.shell_id}}));
    }
    if (isUnknownArray(data.runningProfiles) || isUnknownArray(data.candidates)) {
      applyProjection(data);
    }
    deps.toast(resultMessage(response));
  }

  async function stopProfile(candidate: RunProfileCandidate): Promise<void> {
    const path = deps.getCurrentPath() || state.path;
    const response = asRunFileResponse(
      await deps.requestBackendRunProfileStop({
        ...(path ? { path } : {}),
        projectPath: state.projectPath,
        profileId: candidate.profileId,
        shellId: candidate.shellId,
      }),
    );
    const data = asRunFileResponse(response.data);
    if (response.ok === false) {
      deps.toast(response.error || 'Failed to stop run profile');
      return;
    }
    applyProjection(data);
    deps.toast(
      typeof data.message === 'string' ? data.message : 'Run profile stopped',
    );
  }

  async function performSelection(path: string, selection: RunSelection): Promise<void> {
    const intent: RunIntent = selection.kind === 'currentFile'
      ? { runCurrentFile: true }
      : { profileId: selection.profileId };
    await executeRunIntent(path, intent);
  }

  async function executeRunIntent(path: string, intent: RunIntent): Promise<void> {
    let response = await requestRun({ path, ...intent });
    const data = asRunFileResponse(response.data);
    if (data.action === 'selectRunProfile') {
      const selection = await chooseRunSelection(data);
      if (selection) await performSelection(path, selection);
      return;
    }
    if (data.action === 'confirmDraftSave') {
      const confirmation = await confirmDraftSave(data);
      if (!confirmation.confirmed) return;
      response = await requestRun({
        path,
        ...intent,
        confirmDraftSave: true,
        draftSaveConfirmationKey: confirmation.confirmationKey,
        suppressSaveWarning: confirmation.suppressWarning,
      });
    }
    handleRunResult(response);
  }

  async function runCurrentFile(intent: RunIntent = {}): Promise<void> {
    const path = deps.getCurrentPath();
    if (!path) {
      deps.toast('Open a file first');
      return;
    }
    busy = true;
    render();
    try {
      await executeRunIntent(path, intent);
    } catch (error) {
      console.error('[RUN] Failed to execute file:', error);
      deps.toast(errorMessage(error));
    } finally {
      busy = false;
      render();
    }
  }

  async function stopRunningProfiles(): Promise<void> {
    const runningProfiles = state.runningProfiles;
    if (!runningProfiles.length) return;
    busy = true;
    render();
    try {
      const selected = runningProfiles.length === 1
        ? runningProfiles[0]
        : await chooseStopSelection(runningProfiles);
      if (selected) await stopProfile(selected);
    } catch (error) {
      deps.toast(errorMessage(error));
    } finally {
      busy = false;
      render();
    }
  }

  async function showProfileSelector(): Promise<void> {
    const path = deps.getCurrentPath();
    if (!path) {
      deps.toast('Open a file first');
      return;
    }
    busy = true;
    render();
    try {
      const response = asRunFileResponse(
        await deps.requestBackendRunProfileState({
          path,
          includeAllProfiles: true,
        }),
      );
      if (response.ok === false) {
        deps.toast(response.error || 'Failed to inspect Run Profiles');
        return;
      }
      const data = asRunFileResponse(response.data);
      data.includeRunCurrentFile = true;
      data.message = 'Choose a Run Profile or run the active file';
      const selection = await chooseRunSelection(data);
      if (selection) await performSelection(path, selection);
    } catch (error) {
      deps.toast(errorMessage(error));
    } finally {
      busy = false;
      render();
    }
  }

  return {
    applyProjection,
    refreshState,
    render,
    runCurrentFile,
    showProfileSelector,
    stopRunningProfiles,
  };
}
