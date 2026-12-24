import { h } from '../dom';
import { appState } from '../../app/state';
import { appEvents } from '../../app/events';
import { plural } from '../format';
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

/** How far down the box the latest finished file sits. */
const FOLLOW_POSITION = 0.7;

export class ProcessingView {
  element: HTMLElement;
  private fileTable = new FileTable({ preserveBitDepth: appState.settings.preserveBitDepth });
  private heading: HTMLElement;
  private progressBar: HTMLElement;
  private overallFill: HTMLElement;
  private statusLabel: HTMLElement;
  private countEl: HTMLElement;
  /** Fixed-height box the file table scrolls in, so the progress bar and Stop stay on screen. */
  private scrollBox: HTMLElement;
  /** The furthest finished row the box has scrolled to. */
  private followedRow?: HTMLElement;
  private stopButton: HTMLButtonElement;
  private closeButton: HTMLButtonElement;
  private controller = new AbortController();
  /** False once the run has ended, however it ended. */
  running = true;
  private total: number;
  private finishedCount = 0;
  private failedCount = 0;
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
    this.countEl = h('span', { class: 'readout' });
    this.updateCount();
    this.scrollBox = h('div', { class: 'file-scroll', tabindex: '0', role: 'region', 'aria-label': 'File progress' }, [
      this.fileTable.element,
    ]);

    this.stopButton = h('button', { class: 'danger', onclick: () => this.handleStop() }, ['Stop processing']);
    this.closeButton = h('button', { disabled: true, onclick: () => this.closeAfterFailure() }, ['Close']);

    this.element = h('main', { class: 'main-column' }, [
      h('div', { class: 'panel' }, [
        this.heading,
        h('div', { class: 'progress-header' }, [this.statusLabel, this.countEl]),
        this.progressBar,
        this.scrollBox,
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

  /** Applies the frame's row updates, advances the progress bar, and scrolls to the latest finished file. */
  private flushUpdates(): void {
    this.flushFrame = undefined;
    const finishedRows: HTMLElement[] = [];
    for (const file of this.pendingUpdates.values()) {
      this.fileTable.updateRow(file);
      // Each file reaches a final status exactly once (recordOutcome), so no dedupe needed.
      if (!isFinished(file)) continue;
      this.finishedCount++;
      if (file.status === 'error') this.failedCount++;
      const row = this.fileTable.rowOf(file.id);
      if (row) finishedRows.push(row);
    }
    this.pendingUpdates.clear();
    if (finishedRows.length === 0) return;

    this.updateCount();
    this.follow(finishedRows);
    const pct = this.total > 0 ? (this.finishedCount / this.total) * 100 : 0;
    this.overallFill.style.width = `${pct}%`;
    this.progressBar.setAttribute('aria-valuenow', String(this.finishedCount));
  }

  private updateCount(): void {
    const failed = this.failedCount > 0 ? ` · ${this.failedCount} failed` : '';
    this.countEl.textContent = `${this.finishedCount} of ${this.total}${failed}`;
  }

  /**
   * Keeps the furthest finished row in view, with room below it for the files in
   * progress. Scrolling away from that row stops the following; scrolling back resumes it.
   */
  private follow(finishedRows: HTMLElement[]): void {
    const box = this.scrollBox.getBoundingClientRect();
    if (this.followedRow) {
      const last = this.followedRow.getBoundingClientRect();
      if (last.bottom < box.top || last.top > box.bottom) return;
    }
    const top = (row: HTMLElement) => row.getBoundingClientRect().top;
    const furthest = [...finishedRows, ...(this.followedRow ? [this.followedRow] : [])].reduce((a, b) =>
      top(b) > top(a) ? b : a,
    );
    this.followedRow = furthest;
    const overshoot = furthest.getBoundingClientRect().bottom - (box.top + box.height * FOLLOW_POSITION);
    if (overshoot > 0) this.scrollBox.scrollTop += overshoot;
  }

  /** Moves focus here from the Process button, which the view change removed. */
  focus(): void {
    this.heading.focus();
  }

  /** Reachable only when the run itself failed: otherwise the results dialog closes this view. */
  private closeAfterFailure(): void {
    appState.settleRun(true);
    this.onDone();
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

  private describeOutput({ processedCount, overwrittenCount }: BatchSummary): string {
    const elsewhere = processedCount - overwrittenCount;
    const parts: string[] = [];
    if (overwrittenCount > 0) parts.push(`${plural(overwrittenCount, 'original file')} replaced in place`);
    if (elsewhere > 0) {
      const files = overwrittenCount > 0 ? `${plural(elsewhere, 'other file')} ` : '';
      const root = appState.outputRootHandle;
      const text = root ? `written to "${root.name}/"` : 'downloaded as a ZIP file';
      parts.push(files + (files ? text : text[0].toUpperCase() + text.slice(1)));
    }
    return parts.join(', ') || 'No files were written';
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
    openResultsDialog(summary, this.describeOutput(summary), () => {
      appState.settleRun(summary.aborted);
      this.onDone();
    });
  }

  private finish(status: string): void {
    this.running = false;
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
  return file.status === 'done' || file.status === 'error'; // files skipped by Stop don't count as progress
}
