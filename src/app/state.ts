import type { FileEntry, ProcessingSettings } from './types';
import { sortFiles, type FileSort } from './fileSort';
import { appEvents } from './events';
import { loadSettings, saveSettings } from '../settings/settingsManager';
import { defaultOutputFolderName, resolveDefaultOutputRoot } from '../fs/directoryPicker';
import { canOverwrite } from '../fs/overwriteWriter';
import { ensureReadWrite } from '../fs/permissions';

class AppState {
  settings: ProcessingSettings = loadSettings();
  files: FileEntry[] = [];
  sort: FileSort = { key: 'name', descending: false };
  /** Where the current run writes outputs (set by prepareOutputRoot); undefined means ZIP download. */
  outputRootHandle?: FileSystemDirectoryHandle;
  /** Picked/dropped source folder; its `<name>_trimmed` subfolder is the default output. */
  private sourceRootHandle?: FileSystemDirectoryHandle;
  /** Explicit "Choose output folder…" — sticks until Clear All. */
  private outputRootOverride?: FileSystemDirectoryHandle;
  private batchRootName?: string;

  /** Root folder name of the batch, for naming the ZIP. */
  get rootName(): string | undefined {
    return this.batchRootName;
  }

  /** The first add of a batch names it; later adds keep that name. */
  adoptRootName(name: string | undefined): void {
    this.batchRootName ??= name;
  }

  setFiles(files: FileEntry[]): void {
    this.files = files;
    appEvents.emit('files-changed', { files: this.files });
  }

  addFiles(newFiles: FileEntry[]): void {
    const existingKeys = new Set(this.files.map(fileKey));
    const deduped = newFiles.filter((f) => !existingKeys.has(fileKey(f)));
    this.setFiles(sortFiles([...this.files, ...deduped], this.sort));
  }

  /** Sorts by `key`; asking for the current key again reverses it. */
  sortBy(key: FileSort['key']): void {
    this.sort = { key, descending: this.sort.key === key && !this.sort.descending };
    this.setFiles(sortFiles(this.files, this.sort));
  }

  /** Files a run would process: everything not already done by a stopped run. */
  get pendingFiles(): FileEntry[] {
    return this.files.filter((f) => f.status !== 'done');
  }

  get hasManualTrims(): boolean {
    return this.files.some((f) => f.manualTrim);
  }

  /** Clears the previous run's outcome from every pending file, and returns them. */
  startRun(): FileEntry[] {
    this.files = this.files.map((f) => (f.status === 'done' ? f : requeued(f)));
    return this.pendingFiles;
  }

  /**
   * Tidies the list after a run. A completed one keeps only the files that failed. A
   * stopped one keeps everything still usable, so the rest can be run; overwritten
   * sources are dropped, since the originals they were read from are gone.
   */
  settleRun(aborted: boolean): void {
    const files = aborted
      ? this.files.filter((f) => !f.overwritten).map((f) => (f.status === 'skipped' ? requeued(f) : f))
      : this.files.filter((f) => f.status === 'error');
    if (files.some((f) => f.status !== 'done')) this.setFiles(files);
    else this.clearFiles();
  }

  clearFiles(): void {
    this.files = [];
    this.batchRootName = undefined;
    this.outputRootHandle = undefined;
    this.sourceRootHandle = undefined;
    this.outputRootOverride = undefined;
    appEvents.emit('files-changed', { files: this.files });
  }

  /** The file that takes `id`'s place in the list once it's removed: the next one, else the previous. */
  neighbourOf(id: string): string | undefined {
    const idx = this.files.findIndex((f) => f.id === id);
    if (idx < 0) return undefined;
    return (this.files[idx + 1] ?? this.files[idx - 1])?.id;
  }

  removeFile(id: string): void {
    if (!this.files.some((f) => f.id === id)) return;
    this.files = this.files.filter((f) => f.id !== id);
    appEvents.emit('files-changed', { files: this.files });
  }

  updateFile(id: string, patch: Partial<FileEntry>): void {
    const idx = this.files.findIndex((f) => f.id === id);
    if (idx < 0) return;
    let file = { ...this.files[idx], ...patch };
    if ('manualTrim' in patch) file = requeued(file); // its finished output no longer matches
    this.files = this.files.slice();
    this.files[idx] = file;
    appEvents.emit('file-updated', { file });
  }

  updateSettings(patch: Partial<ProcessingSettings>): void {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    // Outputs from a stopped run no longer match, so those files are due again.
    if (this.files.some((f) => f.status === 'done')) {
      this.setFiles(this.files.map((f) => (f.status === 'done' ? requeued(f) : f)));
    }
    appEvents.emit('settings-changed', { settings: this.settings });
  }

  /**
   * Remembers the source root without touching disk: a dropped folder's handle
   * is read-only until permission is requested, which needs a user gesture.
   */
  useSourceRoot(handle: FileSystemDirectoryHandle): void {
    this.sourceRootHandle = handle;
  }

  setOutputRoot(handle: FileSystemDirectoryHandle): void {
    this.outputRootOverride = handle;
  }

  /** Every pending file will be replaced in place, so nothing goes to the output folder or ZIP. */
  get overwritesEverything(): boolean {
    return this.settings.overwrite && this.pendingFiles.every(canOverwrite);
  }

  /** Folder name outputs will be written to, or undefined for a ZIP download. */
  get outputFolderName(): string | undefined {
    if (this.outputRootOverride) return this.outputRootOverride.name;
    return this.sourceRootHandle && defaultOutputFolderName(this.sourceRootHandle);
  }

  /**
   * Resolves outputRootHandle for a run, creating the default `_trimmed`
   * folder. Call from a user gesture (may prompt for write permission);
   * falls back to ZIP download if permission is refused.
   */
  async prepareOutputRoot(): Promise<void> {
    this.outputRootHandle = undefined;
    const target = this.outputRootOverride ?? this.sourceRootHandle;
    if (!target) return;
    try {
      if (!(await ensureReadWrite(target))) return;
      if (this.overwritesEverything) return; // don't leave an empty output folder behind
      this.outputRootHandle = this.outputRootOverride ?? (await resolveDefaultOutputRoot(target));
    } catch (err) {
      console.warn('Output folder unavailable; falling back to ZIP download.', err);
    }
  }
}

function requeued(file: FileEntry): FileEntry {
  return { ...file, status: 'queued', error: undefined, warning: undefined, stats: undefined, stage: undefined };
}

function fileKey(f: FileEntry): string {
  return f.relativePath + '|' + f.size;
}

export const appState = new AppState();
