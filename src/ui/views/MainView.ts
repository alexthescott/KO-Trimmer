import { h } from '../dom';
import { formatBytes, formatSizeChange, plural } from '../format';
import { appState } from '../../app/state';
import { appEvents } from '../../app/events';
import { evictDecoded } from '../../app/decodedCache';
import type { BatchEstimate } from '../../app/batchEstimate';
import { EstimateScheduler } from '../../app/estimateScheduler';
import { DropZone } from '../components/DropZone';
import { SettingsPanel } from '../components/SettingsPanel';
import { FileTable } from '../components/FileTable';
import { WaveformEditor } from '../components/WaveformEditor';
import { pickWritableDirectory } from '../../fs/directoryPicker';
import { canOverwrite } from '../../fs/overwriteWriter';
import { isFileSystemAccessSupported } from '../../fs/capabilities';
import type { FileEntry } from '../../app/types';

/** Less of the waveform editor than this on screen counts as hidden. */
const MIN_EDITOR_VISIBLE_PX = 200;

export class MainView {
  element: HTMLElement;
  private dropZone: DropZone;
  private fileTable: FileTable;
  private settingsPanel: SettingsPanel;
  private waveformEditor: WaveformEditor;
  private outputLocationEl: HTMLElement;
  private batchEstimateEl: HTMLElement;
  private actionRow: HTMLElement;
  private processButton: HTMLButtonElement;
  private clearButton: HTMLButtonElement;
  private estimates = new EstimateScheduler({
    current: () => ({ files: appState.pendingFiles, settings: appState.settings }),
    listener: {
      onEmpty: () => (this.batchEstimateEl.textContent = ''),
      onPending: () => (this.batchEstimateEl.textContent = 'Estimating…'),
      onFile: (id, estimate) => this.fileTable.setEstimate(id, estimate),
      onUnreadable: (id) => this.fileTable.setUnreadable(id),
      onTotal: (estimate) => this.renderBatchEstimate(estimate),
    },
  });
  private unsubscribers: Array<() => void> = [];

  constructor(onProcess: () => void) {
    this.waveformEditor = new WaveformEditor();
    this.fileTable = new FileTable({
      onSelect: (file: FileEntry) => void this.waveformEditor.show(file),
      onRowClick: () => this.revealEditor(),
      sorting: { current: () => appState.sort, onSort: (key) => appState.sortBy(key) },
      onRemove: (file: FileEntry) => this.removeFile(file),
      preserveBitDepth: appState.settings.preserveBitDepth,
    });
    this.settingsPanel = new SettingsPanel();

    this.dropZone = new DropZone();

    this.outputLocationEl = h('p', { class: 'muted' });
    this.batchEstimateEl = h('span', { class: 'readout muted' });

    this.processButton = h(
      'button',
      {
        class: 'primary',
        disabled: true,
        onclick: () => void this.handleProcess(onProcess),
      },
      ['Process files'],
    );

    this.clearButton = h('button', { onclick: () => this.handleClear() }, ['Clear all']);
    const canPickFolder = isFileSystemAccessSupported();
    const chooseOutputButton = h(
      'button',
      {
        disabled: !canPickFolder,
        title: canPickFolder ? undefined : "This browser can't write to folders, so output downloads as a ZIP.",
        onclick: () => void this.handleChooseOutputDirectory(),
      },
      ['Choose output folder…'],
    );

    const filePanel = h('div', { class: 'panel' }, [
      h('h2', {}, ['Files']),
      this.dropZone.element,
      h('div', { class: 'file-scroll' }, [this.fileTable.element]),
      h('div', { class: 'button-row' }, [this.clearButton, chooseOutputButton, this.outputLocationEl]),
    ]);

    this.actionRow = h('div', { class: 'action-row' }, [this.batchEstimateEl, this.processButton]);

    this.element = h('main', { class: 'layout' }, [
      h('div', { class: 'main-column' }, [
        filePanel,
        this.waveformEditor.element,
        this.settingsPanel.element,
        this.actionRow,
      ]),
    ]);

    this.fileTable.render(appState.files);
    if (appState.files.length > 0) this.fileTable.select((appState.pendingFiles[0] ?? appState.files[0]).id);
    this.updateButtons();
    this.updateOutputLocation();
    this.estimates.schedule();

    this.unsubscribers.push(
      appEvents.on('files-changed', ({ files }) => {
        this.fileTable.render(files);
        this.settingsPanel.refresh();
        this.updateButtons();
        this.updateOutputLocation();
        if (this.fileTable.selectedId === null && files.length > 0) this.fileTable.select(files[0].id);
        this.estimates.schedule();
      }),
      appEvents.on('file-updated', ({ file }) => {
        this.fileTable.updateRow(file);
        this.updateButtons();
        this.estimates.schedule();
      }),
      appEvents.on('settings-changed', ({ settings }) => {
        this.fileTable.setPreserveBitDepth(settings.preserveBitDepth);
        this.updateOutputLocation();
        this.estimates.schedule();
      }),
    );

    document.addEventListener('keydown', this.handleKeyDown);
  }

  private updateButtons(): void {
    const total = appState.files.length;
    const pending = appState.pendingFiles.length;
    this.processButton.disabled = pending === 0;
    this.processButton.textContent = pending < total ? `Process remaining ${pending}` : 'Process files';
    this.clearButton.disabled = total === 0;
  }

  // ---- keyboard (port of JUCE MainComponent::keyPressed) -------------------

  private handleKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, select, textarea, button, [contenteditable]')) return;
    if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (appState.files.length === 0) return;
      e.preventDefault();
      this.fileTable.selectAdjacent(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === ' ') {
      if (!this.waveformEditor.hasFile) return;
      e.preventDefault();
      this.waveformEditor.toggleDefaultPlayback();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      const file = appState.files.find((f) => f.id === this.fileTable.selectedId);
      if (!file) return;
      e.preventDefault();
      if (confirm(`Remove "${file.name}" from the list?\n\nThe file on disk isn't affected.`)) {
        this.removeFile(file);
      }
    }
  };

  private removeFile(file: FileEntry): void {
    const wasSelected = this.fileTable.selectedId === file.id;
    const hadFocus = this.fileTable.element.contains(document.activeElement);
    if (wasSelected) this.waveformEditor.stop();
    evictDecoded(file.id);
    const nextId = appState.neighbourOf(file.id);
    appState.removeFile(file.id);
    if (wasSelected) {
      this.fileTable.selectedId = null;
      if (nextId) this.fileTable.select(nextId);
      else void this.waveformEditor.show(undefined);
    }
    if (hadFocus) this.fileTable.focusSelected(); // the removed row took the focus with it
  }

  /** Stacked layouts can leave the editor below the fold, where picking a file would seem to do nothing. */
  private revealEditor(): void {
    const editor = this.waveformEditor.element;
    const visibleBottom = this.actionRow.getBoundingClientRect().top;
    if (editor.getBoundingClientRect().top < visibleBottom - MIN_EDITOR_VISIBLE_PX) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    editor.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  private handleClear(): void {
    if (appState.hasManualTrims && !confirm('Clear the list?\n\nThe trims you set by hand will be lost.')) return;
    this.waveformEditor.stop();
    this.fileTable.selectedId = null;
    appState.files.forEach((f) => evictDecoded(f.id));
    appState.clearFiles();
    void this.waveformEditor.show(undefined);
  }

  // ---- processing ---------------------------------------------------------

  private async handleProcess(onProcess: () => void): Promise<void> {
    // Before any confirm(): the permission prompt needs the click's user activation.
    await appState.prepareOutputRoot();
    if (appState.settings.overwrite) {
      const count = appState.pendingFiles.filter(canOverwrite).length;
      if (
        count > 0 &&
        !confirm(
          `Overwrite ${plural(count, 'original file')}?\n\n` +
            "The trimmed versions replace the source files. You can't undo this.",
        )
      ) {
        return;
      }
    }
    this.waveformEditor.stop();
    onProcess();
  }

  // ---- batch size estimate ------------------------------------------------

  private renderBatchEstimate(estimate: BatchEstimate): void {
    const { originalBytes, estimatedBytes, analysed, unreadable, total } = estimate;
    const checked = analysed + unreadable;
    const parts = [plural(total, 'file')];
    if (analysed > 0) {
      const change = formatSizeChange(originalBytes, estimatedBytes);
      parts.push(`${formatBytes(originalBytes)} → ~${formatBytes(estimatedBytes)} (${change})`);
    }
    if (unreadable > 0) parts.push(`${unreadable} can't be read`);
    if (checked < total) parts.push(`analysed ${checked}/${total}`);
    this.batchEstimateEl.textContent = parts.join(' · ');
  }

  // ---- output location ----------------------------------------------------

  private updateOutputLocation(): void {
    if (appState.files.length === 0) {
      this.outputLocationEl.textContent = '';
      return;
    }
    if (appState.overwritesEverything) {
      this.outputLocationEl.textContent = 'Output: replaces the original files';
      return;
    }
    const folder = appState.outputFolderName;
    if (folder) {
      this.outputLocationEl.textContent = `Output: ${folder}/`;
    } else {
      this.outputLocationEl.textContent = isFileSystemAccessSupported()
        ? 'Output: ZIP download, unless you choose an output folder'
        : "Output: ZIP download. This browser can't write to folders (Chrome and Edge can).";
    }
  }

  private async handleChooseOutputDirectory(): Promise<void> {
    const handle = await pickWritableDirectory();
    if (!handle) return;
    appState.setOutputRoot(handle);
    this.updateOutputLocation();
  }

  destroy(): void {
    this.estimates.cancel();
    document.removeEventListener('keydown', this.handleKeyDown);
    this.dropZone.destroy();
    this.waveformEditor.destroy();
    this.settingsPanel.destroy();
    this.unsubscribers.forEach((u) => u());
  }
}
