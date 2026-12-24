import { h } from '../dom';
import { formatBytes, formatSizeChange } from '../format';
import type { FileSort } from '../../app/fileSort';
import type { FileEntry } from '../../app/types';
import { formatLabel, formatShortLabel, sameFormat } from '../../audio/sampleFormat';
import { chooseOutputFormat, outputContainerFor } from '../../audio/outputContainer';
import type { FileEstimate } from '../../app/batchEstimate';
import { extensionOf } from '../../app/fileNames';

const STAGE_LABEL: Record<string, string> = {
  decode: 'Decoding…',
  trim: 'Trimming…',
  downmix: 'Mixing…',
  speedup: 'Speeding up…',
  resample: 'Resampling…',
  encode: 'Encoding…',
};

export interface FileTableOptions {
  onSelect?: (file: FileEntry) => void;
  /** Called after onSelect when the user clicked or tapped the row. */
  onRowClick?: () => void;
  /** When provided, the File and Size heads sort the list. */
  sorting?: { current: () => FileSort; onSort: (key: FileSort['key']) => void };
  /** When provided, each row gets a remove (✕) button. */
  onRemove?: (file: FileEntry) => void;
  /** The Preserve Bit Depth setting, which decides the bit-depth tags. */
  preserveBitDepth: boolean;
}

export class FileTable {
  element: HTMLElement;
  private selected: string | null = null;
  private options: FileTableOptions;
  private preserveBitDepth: boolean;
  private lastFiles: FileEntry[] = [];
  private estimates = new Map<string, FileEstimate>();
  private unreadable = new Set<string>();
  private sizeCells = new Map<string, HTMLElement>();
  private nameCells = new Map<string, HTMLElement>();
  private statusCells = new Map<string, HTMLElement>();
  private rowIndexById = new Map<string, number>();
  private rows = new Map<string, HTMLTableRowElement>();

  constructor(options: FileTableOptions) {
    this.options = options;
    this.preserveBitDepth = options.preserveBitDepth;
    this.element = h('table', { class: options.onSelect ? 'file-table selectable' : 'file-table' });
  }

  get selectedId(): string | null {
    return this.selected;
  }

  /** Moves the highlight without notifying onSelect — touches two rows, not a re-render. */
  set selectedId(id: string | null) {
    if (this.selected !== null) this.markRow(this.rows.get(this.selected), false);
    this.selected = id;
    if (id !== null) this.markRow(this.rows.get(id), true);
  }

  /** The selected row is the table's one tab stop; Up/Down move it from there. */
  private markRow(row: HTMLElement | undefined, selected: boolean): void {
    if (!row) return;
    row.classList.toggle('selected', selected);
    if (selected) {
      row.setAttribute('aria-current', 'true');
      row.tabIndex = 0;
    } else {
      row.removeAttribute('aria-current');
      row.removeAttribute('tabindex');
    }
  }

  rowOf(id: string): HTMLElement | undefined {
    return this.rows.get(id);
  }

  focusSelected(): void {
    if (this.selected !== null) this.rows.get(this.selected)?.focus();
  }

  select(id: string | null): void {
    this.selectedId = id;
    const file = this.lastFiles.find((f) => f.id === id);
    if (file) this.options.onSelect?.(file);
  }

  /** Re-tags every row when the setting actually changes (settings fire on every slider tick). */
  setPreserveBitDepth(value: boolean): void {
    if (value === this.preserveBitDepth) return;
    this.preserveBitDepth = value;
    this.render(this.lastFiles);
  }

  /** Moves the selection `delta` rows up/down, clamped to the list. */
  selectAdjacent(delta: number): void {
    if (this.lastFiles.length === 0) return;
    const current = this.lastFiles.findIndex((f) => f.id === this.selectedId);
    const next = current === -1 ? 0 : Math.min(this.lastFiles.length - 1, Math.max(0, current + delta));
    if (next === current) return;
    const hadFocus = this.element.contains(document.activeElement);
    this.select(this.lastFiles[next].id);
    if (hadFocus) this.focusSelected();
    this.element.querySelector('tr.selected')?.scrollIntoView({ block: 'nearest' });
  }

  /** Records one file's estimate and updates its Size and name cells in place. */
  setEstimate(id: string, estimate: FileEstimate): void {
    this.estimates.set(id, estimate);
    const file = this.lastFiles.find((f) => f.id === id);
    if (!file) return;
    this.sizeCells.get(id)?.replaceChildren(sizeText(file, estimate.bytes));
    this.nameCells.get(id)?.replaceChildren(...this.nameCellContents(file, estimate.peak));
  }

  /** Flags a queued file the estimate couldn't decode, before a run fails on it. */
  setUnreadable(id: string): void {
    this.unreadable.add(id);
    const file = this.lastFiles.find((f) => f.id === id);
    if (file) this.updateRow(file);
  }

  /** Patches one row's cells in place — O(1) DOM work, unlike a full render. */
  updateRow(file: FileEntry): void {
    const idx = this.rowIndexById.get(file.id);
    if (idx === undefined) return;
    this.lastFiles[idx] = file;
    const estimate = this.estimates.get(file.id);
    this.nameCells.get(file.id)?.replaceChildren(...this.nameCellContents(file, estimate?.peak));
    this.sizeCells.get(file.id)?.replaceChildren(sizeText(file, estimate?.bytes));
    const statusCell = this.statusCells.get(file.id);
    if (statusCell) {
      this.fillStatus(statusCell, file);
    }
  }

  render(files: FileEntry[]): void {
    this.lastFiles = [...files];
    this.sizeCells.clear();
    this.nameCells.clear();
    this.statusCells.clear();
    this.rows.clear();
    this.rowIndexById = new Map(files.map((f, i) => [f.id, i]));
    if (files.length === 0) {
      this.element.replaceChildren();
      return;
    }

    const rows = files.map((file) => {
      const removeCell = this.options.onRemove
        ? h('td', { class: 'row-action' }, [
            h(
              'button',
              {
                class: 'icon-button',
                title: 'Remove from list',
                'aria-label': `Remove ${file.name}`,
                onclick: (e: Event) => {
                  e.stopPropagation();
                  this.options.onRemove!(file);
                },
              },
              ['✕'],
            ),
          ])
        : null;
      const estimate = this.estimates.get(file.id);
      const sizeCell = h('td', { class: 'readout size-cell' }, [sizeText(file, estimate?.bytes)]);
      this.sizeCells.set(file.id, sizeCell);
      const nameCell = h('td', {}, this.nameCellContents(file, estimate?.peak));
      this.nameCells.set(file.id, nameCell);
      const statusCell = h('td');
      this.fillStatus(statusCell, file);
      this.statusCells.set(file.id, statusCell);
      const row = h('tr', {}, [nameCell, sizeCell, statusCell, removeCell]);
      if (file.id === this.selectedId) this.markRow(row, true);
      if (this.options.onSelect) {
        row.addEventListener('click', () => {
          this.select(file.id);
          this.options.onRowClick?.();
        });
      }
      this.rows.set(file.id, row);
      return row;
    });

    this.element.replaceChildren(
      h('thead', {}, [
        h('tr', {}, [
          this.sortableHead('name', 'File'),
          this.sortableHead('size', 'Size', 'Original → new size (~ = estimate)'),
          h('th', {}, ['Status']),
          this.options.onRemove ? h('th', { 'aria-label': 'Remove' }) : null,
        ]),
      ]),
      h('tbody', {}, rows),
    );
  }

  private sortableHead(key: FileSort['key'], label: string, title?: string): HTMLElement {
    const { sorting } = this.options;
    if (!sorting) return h('th', { title }, [label]);
    const { key: currentKey, descending } = sorting.current();
    const active = currentKey === key;
    const button = h(
      'button',
      {
        class: 'sort-button',
        title,
        onclick: () => {
          sorting.onSort(key);
          this.element.querySelector<HTMLElement>(`[data-sort="${key}"]`)?.focus(); // the heads were re-rendered
        },
        'data-sort': key,
      },
      [label, h('span', { 'aria-hidden': 'true' }, [active ? (descending ? ' ↓' : ' ↑') : ''])],
    );
    return h('th', { 'aria-sort': active ? (descending ? 'descending' : 'ascending') : undefined }, [button]);
  }

  /** A short status that never wraps, then any longer explanation, which does. */
  private fillStatus(cell: HTMLElement, file: FileEntry): void {
    const { label, detail, tone } = describeStatus(file, this.unreadable.has(file.id));
    cell.className = `status status-${tone}`;
    cell.replaceChildren(
      h('span', { class: 'status-label' }, [label]),
      ...(detail ? [' ', h('span', { class: 'status-detail' }, [detail])] : []),
    );
  }

  private nameCellContents(file: FileEntry, peak: number | undefined): Array<Node | string> {
    const tags = [
      file.manualTrim ? h('span', { class: 'tag' }, ['Manual trim']) : null,
      bitDepthTag(file, this.preserveBitDepth, peak),
    ];
    return [file.relativePath, ...tags.filter((tag): tag is HTMLElement => tag !== null)];
  }
}

interface StatusDescription {
  label: string;
  detail?: string;
  tone: FileEntry['status'] | 'warning';
}

function describeStatus(file: FileEntry, unreadable: boolean): StatusDescription {
  switch (file.status) {
    case 'queued':
      if (unreadable) return { label: "Can't read", detail: 'Damaged or unsupported file', tone: 'error' };
      return { label: 'Queued', tone: 'queued' };
    case 'processing':
      return { label: (file.stage && STAGE_LABEL[file.stage]) ?? 'Processing…', tone: 'processing' };
    case 'done': {
      if (!file.stats) return { label: 'Done', tone: 'done' };
      const change = formatSizeChange(file.stats.originalBytes, file.stats.outputBytes);
      if (file.stats.notTrimmed) {
        const detail = file.warning?.replace(/^Not trimmed: /, '');
        return { label: `Not trimmed (${change})`, detail, tone: 'warning' };
      }
      return { label: `Trimmed (${change})`, detail: file.warning, tone: 'done' };
    }
    case 'error':
      return { label: 'Failed', detail: file.error ?? 'Unknown error', tone: 'error' };
    case 'skipped':
      return { label: 'Not processed', tone: 'skipped' };
  }
}

/** "old → new": actual output size once processed, otherwise the estimate (prefixed ~). */
function sizeText(file: FileEntry, estimate: number | undefined): string {
  const original = formatBytes(file.size);
  if (file.status === 'done' && file.stats) return `${original} → ${formatBytes(file.stats.outputBytes)}`;
  if (estimate !== undefined) return `${original} → ~${formatBytes(estimate)}`;
  return original;
}

/**
 * Tag for files whose bit depth changes on output, e.g. "32f→16", or that
 * stay 32-bit float because a lower bit depth would clip (`peak` from the
 * estimate; the title says why).
 */
function bitDepthTag(file: FileEntry, preserveBitDepth: boolean, peak: number | undefined): HTMLElement | null {
  const source = file.sourceFormat;
  const container = outputContainerFor(extensionOf(file.name));
  const { format: output, clipNote } = chooseOutputFormat(container, source, preserveBitDepth, peak);
  if (clipNote) return h('span', { class: 'tag', title: clipNote }, ['32f, avoids clipping']);
  if (!source || !output || sameFormat(source, output)) return null;
  return h('span', { class: 'tag', title: `${formatLabel(source)} → ${formatLabel(output)}` }, [
    `${formatShortLabel(source)}→${formatShortLabel(output)}`,
  ]);
}
