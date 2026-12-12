import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { AppUpdateView } from '../src/app-updates.ts';
import type { ApiMethod } from '../src/engine/types.ts';
import { CHANNELS, type SkillerBridge } from './bridge.ts';

/** Electron wraps a handler's error as "Error invoking remote method '…': Error: <message>"; keep the message. */
const rethrow = (error: unknown): never => {
  const message = error instanceof Error ? error.message : String(error);
  throw new Error(message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, ''));
};
const call = (method: ApiMethod, ...args: unknown[]) => ipcRenderer.invoke(CHANNELS.api, method, args).catch(rethrow);

const bridge: SkillerBridge = {
  api: {
    scan: () => call('scan'),
    workflows: () => call('workflows'),
    workflow: (entry) => call('workflow', entry),
    createWorkflow: (input) => call('createWorkflow', input),
    updateWorkflow: (input) => call('updateWorkflow', input),
    deleteWorkflow: (id) => call('deleteWorkflow', id),
    restoreWorkflow: (workflow) => call('restoreWorkflow', workflow),
    readSkillFile: (path) => call('readSkillFile', path),
    overview: () => call('overview'),
    skills: () => call('skills'),
    library: () => call('library'),
    skillDetail: (name) => call('skillDetail', name),
    settings: () => call('settings'),
    updateSettings: (patch) => call('updateSettings', patch),
    onboarding: () => call('onboarding'),
    setOnboarding: (input) => call('setOnboarding', input),
    fetchRepo: (url) => call('fetchRepo', url),
    planAdd: (input) => call('planAdd', input),
    planCreate: (input) => call('planCreate', input),
    planSave: (input) => call('planSave', input),
    saveDraft: (input) => call('saveDraft', input),
    planApplyDraft: (name) => call('planApplyDraft', name),
    editors: () => call('editors'),
    openInEditor: (name, app) => call('openInEditor', name, app),
    editorChanges: (name) => call('editorChanges', name),
    planSync: (input) => call('planSync', input),
    planResolveDrift: (input) => call('planResolveDrift', input),
    planResolveClash: (input) => call('planResolveClash', input),
    planDelete: (input) => call('planDelete', input),
    applyPlan: (planId) => call('applyPlan', planId),
    retryFailed: (actionId) => call('retryFailed', actionId),
    undo: (actionId) => call('undo', actionId),
    history: (skill) => call('history', skill),
    proposeEdit: (input) => call('proposeEdit', input),
    proposal: (id) => call('proposal', id),
    skillProposals: (skill) => call('skillProposals', skill),
    askProposal: (input) => call('askProposal', input),
    discardProposal: (id) => call('discardProposal', id),
    planProposal: (id) => call('planProposal', id),
    check: (skill) => call('check', skill),
    draftCheck: (skill, options) => call('draftCheck', skill, options),
    saveCheckPrompts: (input) => call('saveCheckPrompts', input),
    runCheck: (skill, options) => call('runCheck', skill, options),
    compareAnswers: (input) => call('compareAnswers', input),
    pickAnswer: (input) => call('pickAnswer', input),
    cancelCheck: (skill) => call('cancelCheck', skill),
    checks: () => call('checks'),
    workTest: (input) => call('workTest', input),
    draftWorkTest: (input) => call('draftWorkTest', input),
    saveWorkTasks: (input) => call('saveWorkTasks', input),
    runWorkTest: (input) => call('runWorkTest', input),
    usage: () => call('usage'),
    agentSettings: () => call('agentSettings'),
    updateAgentSettings: (input) => call('updateAgentSettings', input),
    evals: () => call('evals'),
    draftEval: (target, options) => call('draftEval', target, ...(options ? [options] : [])),
    studio: (suiteId) => call('studio', suiteId),
    answerAgent: (input) => call('answerAgent', input),
    askAgent: (input) => call('askAgent', input),
    editSuite: (input) => call('editSuite', input),
    discardDraft: (input) => call('discardDraft', input),
    endDraft: (suiteId) => call('endDraft', suiteId),
    testPlan: (input) => call('testPlan', input),
    startTest: (input) => call('startTest', input),
    approvalSummary: (input) => call('approvalSummary', input),
    approveSuite: (input) => call('approveSuite', input),
    startRun: (input) => call('startRun', input),
    run: (runId) => call('run', runId),
    trial: (input) => call('trial', input),
    cancelRun: (runId) => call('cancelRun', runId),
    scores: (target) => call('scores', target),
    evidence: () => call('evidence'),
    reviewGrade: (input) => call('reviewGrade', input),
    markTask: (input) => call('markTask', input),
    addFailureAsTask: (input) => call('addFailureAsTask', input),
    thresholds: (suiteId) => call('thresholds', suiteId),
    setThresholds: (input) => call('setThresholds', input),
    markBaseline: (input) => call('markBaseline', input),
    compareRuns: (input) => call('compareRuns', input),
    teamView: () => call('teamView'),
    teamSync: () => call('teamSync'),
    teamProbe: (input) => call('teamProbe', input),
    teamPair: (input) => call('teamPair', input),
    teamCancelProbe: (input) => call('teamCancelProbe', input),
    teamDisconnect: () => call('teamDisconnect'),
    sharePreview: (input) => call('sharePreview', input),
    share: (input) => call('share', input),
    suggestPreview: (input) => call('suggestPreview', input),
    suggest: (input) => call('suggest', input),
    teamProposal: (input) => call('teamProposal', input),
    reviewProposal: (input) => call('reviewProposal', input),
    resubmitProposal: (input) => call('resubmitProposal', input),
    proposeUndo: (input) => call('proposeUndo', input),
    planGetCopy: (input) => call('planGetCopy', input),
    updatePreview: (input) => call('updatePreview', input),
    planTeamUpdate: (input) => call('planTeamUpdate', input),
    stopSharing: (input) => call('stopSharing', input),
    setMemberRole: (input) => call('setMemberRole', input),
    setEvalAccess: (input) => call('setEvalAccess', input),
    teamDevices: () => call('teamDevices'),
    revokeDevice: (input) => call('revokeDevice', input),
    teamAudit: () => call('teamAudit'),
    proposeTeamSuite: (input) => call('proposeTeamSuite', input),
    runTeamEval: (input) => call('runTeamEval', input),
    teamRun: (input) => call('teamRun', input),
    teamTrial: (input) => call('teamTrial', input),
    teamScores: (input) => call('teamScores', input),
    teamWorkflows: () => call('teamWorkflows'),
    teamWorkflow: (input) => call('teamWorkflow', input),
  },
  team: {
    subscribe: (listener) => {
      const handler = () => listener();
      ipcRenderer.on(CHANNELS.teamChanged, handler);
      return () => { ipcRenderer.removeListener(CHANNELS.teamChanged, handler); };
    },
  },
  appUpdate: {
    view: () => ipcRenderer.invoke(CHANNELS.updateView),
    check: () => ipcRenderer.invoke(CHANNELS.updateCheck),
    download: () => ipcRenderer.invoke(CHANNELS.updateDownload),
    cancel: () => ipcRenderer.invoke(CHANNELS.updateCancel),
    install: () => ipcRenderer.invoke(CHANNELS.updateInstall),
    openInstaller: () => ipcRenderer.invoke(CHANNELS.updateOpenInstaller),
    subscribe: (listener) => {
      const handler = (_event: IpcRendererEvent, view: AppUpdateView) => listener(view);
      ipcRenderer.on(CHANNELS.updateChanged, handler);
      return () => { ipcRenderer.removeListener(CHANNELS.updateChanged, handler); };
    },
    dismissed: () => ipcRenderer.invoke(CHANNELS.updateDismissed),
    dismiss: (key) => ipcRenderer.invoke(CHANNELS.updateDismiss, key),
    onOpen: (listener) => {
      const handler = () => listener();
      ipcRenderer.on(CHANNELS.updateOpen, handler);
      return () => { ipcRenderer.removeListener(CHANNELS.updateOpen, handler); };
    },
  },
};

contextBridge.exposeInMainWorld('skiller', bridge);
