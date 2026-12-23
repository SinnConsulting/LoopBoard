import * as vscode from 'vscode';
import { Store, DebugLevel } from './store';
import { TerminalManager } from './terminals';
import { SidebarProvider } from './sidebar';
import { Controller, explicitLookup } from './controller';
import { ContextReader } from './contextreader';
import { isLoopId, resolveModels, readModelsConfig, resolveOrchestrator, resolveTaskDefaults, aliasEnv } from './model';

const LEGACY_LOOP_CHECK_MS = 5000;

let activeStore: Store | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    return;
  }

  let controller: Controller;
  const store = new Store(
    folder,
    () => vscode.workspace.getConfiguration('loopBoard').get<DebugLevel>('debug', 'off'),
    () => vscode.workspace.getConfiguration('loopBoard').get<unknown>('backup.days', 7)
  );
  activeStore = store;
  const terminals = new TerminalManager(
    () => folder.uri,
    () => folder.name,
    () => store.loopText,
    () => {
      const c = vscode.workspace.getConfiguration('loopBoard');
      const set = explicitLookup(c);
      const models = resolveModels(readModelsConfig(<T>(k: string, d: T) => c.get<T>(k, d), set));
      return {
        permissionMode: c.get<string>('permissionMode', 'auto'),
        interval: c.get<number | string>('loopInterval', 5),
        orchestrator: resolveOrchestrator(set),
        models,
        defaults: resolveTaskDefaults(set),
        env: aliasEnv(models),
      };
    },
    () => store.roleLoops,
    (models) => store.writeModels(models),
    (level, event, detail) => store.debugLog(level, event, detail)
  );
  const sidebar = new SidebarProvider(context.extensionUri);
  const contextReader = new ContextReader(
    () => folder.uri.fsPath,
    () => folder.name,
    (loop) => terminals.spawnName(loop),
    (level, event, detail) => store.debugLog(level, event, detail)
  );
  controller = new Controller(context.extensionUri, store, terminals, sidebar, context.globalState, contextReader);
  controller.stampBuild();

  context.subscriptions.push(
    { dispose: () => store.dispose() },
    { dispose: () => terminals.dispose() },
    { dispose: () => controller.dispose() },
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewId, sidebar),
    vscode.commands.registerCommand('loopBoard.openBoard', () => controller.openBoard()),
    vscode.commands.registerCommand('loopBoard.refresh', () => controller.refresh()),
    vscode.commands.registerCommand('loopBoard.spawnLoop', (loop?: unknown) => terminals.spawn(isLoopId(loop) ? loop : 'orchestrator')),
    vscode.commands.registerCommand('loopboard.init', () => controller.onCreateFiles()),
    vscode.commands.registerCommand('loopBoard.whatsNew', () => controller.showWhatsNew('command')),
    vscode.commands.registerCommand('loopBoard.showLove', () => controller.showLove())
  );

  store.debugLog('info', 'activate', folder.name);
  store.startWatching();
  void controller.autoMigrateSettings()
    .then(() => controller.autoHeal())
    .then(() => controller.autoSyncTemplates())
    .then(() => controller.refresh());
  const legacyCheck = setTimeout(() => void controller.maybeStopLegacyLoops(), LEGACY_LOOP_CHECK_MS);
  context.subscriptions.push({ dispose: () => clearTimeout(legacyCheck) });
  void controller.maybeShowGettingStarted();
  void controller.maybeShowWhatsNew();
}

export async function deactivate(): Promise<void> {
  await activeStore?.flushDebug();
}
