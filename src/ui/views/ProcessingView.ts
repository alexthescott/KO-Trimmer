import { h } from '../dom';
import { appState } from '../../app/state';
import { appEvents } from '../../app/events';
import { errorMessage } from '../../app/errors';
import { FileTable } from '../components/FileTable';
import { openResultsDialog } from '../components/ResultsDialog';
import { processBatch, type BatchSummary } from '../../app/processBatch';
import {
  DiskZipOutputSink,
  FsAccessOutputSink,
  WorkerZipOutputSink,
  ZipOutputSink,
  type OutputSink,
} from '../../fs/outputWriter';
import type { FileEntry } from '../../app/types';
import { TRIMMED_SUFFIX } from '../../fs/dragDropEntries';

export class ProcessingView {
  element: HTMLElement;
  private fileTable = new FileTable({ preserveBitDepth: appState.settings.preserveBitDepth });
  private heading: HTMLElement;
  private progressBar: HTMLElement;
  private overallFill: HTMLElement;
  private statusLabel: HTMLElement;
  private logEl: HTMLElement;
  private stopButton: HTMLButtonElement;
  private closeButton: HTMLButtonElement;
  private controller = new AbortController();
  private total: number;
  private finishedCount = 0;
  /** Row updates waiting for the next frame; workers can report far faster than the screen redraws. */
  private pendingUpdates = new Map<string, FileEntry>();
  private flushFrame?: number;
  private unsubscribe: () => void;
  private onDone: () => void;

  constructor(files: FileEntry[], onDone: () => void) {
    this.onDone = onDone;
    this.total = files.length;

    this.overallFill = h('div', { class: 'progress-bar-fill' });
    this.progressBar = h(
      'div',
      {
        class: 'progress-bar',
        role: 'progressbar',
        'aria-label': 'Files processed',
        'aria-valuemin': 0,
        'aria-valuemax': this.total,
        'aria-valuenow': 0,
      },
      [this.overallFill],
    );
    this.heading = h('h2', { tabindex: '-1' }, ['Processing']);
    this.statusLabel = h('p', { role: 'status' }, ['Processing files…']);
    this.logEl = h('div', { class: 'log' });

    this.stopButton = h('button', { class: 'danger', onclick: () => this.handleStop() }, ['Stop processing']);
    this.closeButton = h('button', { disabled: true, onclick: () => this.onDone() }, ['Close']);

    this.element = h('main', { class: 'main-column' }, [
      h('div', { class: 'panel' }, [
        this.heading,
        this.statusLabel,
        this.progressBar,
        this.fileTable.element,
        this.logEl,
        h('div', { class: 'button-row' }, [this.stopButton, this.closeButton]),
      ]),
    ]);

    this.fileTable.render(files);

    this.unsubscribe = appEvents.on('file-updated', ({ file }) => {
      this.pendingUpdates.set(file.id, file);
      this.flushFrame ??= requestAnimationFrame(() => this.flushUpdates());
    });

    void this.run(files);
  }

  /** Applies the frame's row updates, logs newly finished files, and advances the progress bar. */
  private flushUpdates(): void {
    this.flushFrame = undefined;
    const logLines: HTMLElement[] = [];
    for (const file of this.pendingUpdates.values()) {
      this.fileTable.updateRow(file);
      // Each file reaches a final status exactly once (recordOutcome), so no dedupe needed.
      if (!isFinished(file)) continue;
      this.finishedCount++;
      const icon = file.status === 'done' ? '✓' : file.status === 'error' ? '✕' : '–';
      logLines.push(h('div', {}, [`${icon} ${file.relativePath}${file.error ? ': ' + file.error : ''}`]));
    }
    this.pendingUpdates.clear();
    if (logLines.length === 0) return;

    this.logEl.append(...logLines);
    this.logEl.scrollTop = this.logEl.scrollHeight;
    const pct = this.total > 0 ? (this.finishedCount / this.total) * 100 : 0;
    this.overallFill.style.width = `${pct}%`;
    this.progressBar.setAttribute('aria-valuenow', String(this.finishedCount));
  }

  /** Moves focus here from the Process button, which the view change removed. */
  focus(): void {
    this.heading.focus();
  }

  private handleStop(): void {
    this.controller.abort();
    this.stopButton.disabled = true;
    this.statusLabel.textContent = 'Stopping…';
  }

  private async buildOutputSink(): Promise<OutputSink> {
    if (appState.outputRootHandle) {
      return new FsAccessOutputSink(appState.outputRootHandle);
    }
    const zipName = `${appState.rootName ?? 'sample-trimmer-output'}${TRIMMED_SUFFIX}.zip`;
    return (
      (await DiskZipOutputSink.create(zipName)) ??
      (await WorkerZipOutputSink.create(zipName)) ??
      new ZipOutputSink(zipName)
    );
  }

  private describeOutput(): string {
    if (appState.outputRootHandle) {
      return `Written to "${appState.outputRootHandle.name}/"`;
    }
    return 'Downloaded as a ZIP file';
  }

  private async run(files: FileEntry[]): Promise<void> {
    let summary: BatchSummary;
    try {
      const sink = await this.buildOutputSink();
      summary = await processBatch({
        files,
        settings: appState.settings,
        outputSink: sink,
        signal: this.controller.signal,
        onFileUpdate: (id, patch) => appState.updateFile(id, patch),
      });
    } catch (err) {
      this.finish(`Processing failed: ${errorMessage(err)}`);
      return;
    }

    this.finish(summary.aborted ? 'Stopped' : 'Processing complete');
    // A completed batch empties the sample bucket on dismissal; a stopped one keeps
    // its files so the remainder can be run again.
    openResultsDialog(summary, this.describeOutput(), () => {
      if (!summary.aborted) appState.clearFiles();
      this.onDone();
    });
  }

  private finish(status: string): void {
    this.statusLabel.textContent = status;
    this.stopButton.style.display = 'none';
    this.closeButton.disabled = false;
  }

  destroy(): void {
    this.unsubscribe();
    if (this.flushFrame !== undefined) cancelAnimationFrame(this.flushFrame);
  }
}

function isFinished(file: FileEntry): boolean {
  return file.status === 'done' || file.status === 'error' || file.status === 'skipped';
}
