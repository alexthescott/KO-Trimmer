import { h } from '../dom';
import { isUsableSample, resolveDroppedItems, SUPPORTED_EXTENSIONS, type DroppedEntry } from '../../fs/dragDropEntries';
import { pickDirectory, pickFiles } from '../../fs/directoryPicker';
import { isFileSystemAccessSupported } from '../../fs/capabilities';
import { toFileEntries, deriveRootName } from '../../app/fileEntries';
import { appState } from '../../app/state';

/** `accept` for the file input: extensions as well as audio/*, since .aif etc. often lack a MIME type. */
const ACCEPT = ['audio/*', ...SUPPORTED_EXTENSIONS.map((ext) => `.${ext}`)].join(',');

export class DropZone {
  element: HTMLElement;
  private zone: HTMLElement;
  private notice: HTMLElement;
  private folderInput: HTMLInputElement;
  private filesInput: HTMLInputElement;

  constructor() {
    const button = (label: string, choose: () => Promise<void>) =>
      h(
        'button',
        {
          type: 'button',
          onclick: (e: Event) => {
            e.stopPropagation(); // the zone's own click also opens the folder picker
            void choose();
          },
        },
        [label],
      );

    // The buttons are the keyboard and screen-reader route; clicking anywhere else in the zone is a shortcut.
    const zone = h('div', { class: 'drop-zone' }, [
      h('p', {}, [
        h('span', { class: 'fine-pointer' }, ['Drop audio files or folders here']),
        h('span', { class: 'coarse-pointer' }, ['Add audio files or a folder']),
      ]),
      h('p', { class: 'muted' }, [SUPPORTED_EXTENSIONS.map((ext) => `.${ext}`).join(' ')]),
      h('div', { class: 'button-row' }, [
        button('Choose folder…', () => this.handleChooseFolder()),
        button('Choose files…', () => this.handleChooseFiles()),
      ]),
    ]);

    this.zone = zone;
    zone.addEventListener('click', () => void this.handleChooseFolder());

    this.folderInput = this.hiddenInput({ webkitdirectory: true });
    // No folder picking on iOS, so plain multi-file selection must always be available.
    this.filesInput = this.hiddenInput({ accept: ACCEPT });

    this.notice = h('p', { class: 'muted drop-notice', role: 'status' });
    this.element = h('div', {}, [zone, this.notice, this.folderInput, this.filesInput]);

    // The whole window takes drops: missing the box would make the browser open the file instead.
    window.addEventListener('dragover', this.onDragOver);
    window.addEventListener('dragleave', this.onDragLeave);
    window.addEventListener('drop', this.onDrop);
  }

  destroy(): void {
    window.removeEventListener('dragover', this.onDragOver);
    window.removeEventListener('dragleave', this.onDragLeave);
    window.removeEventListener('drop', this.onDrop);
  }

  private onDragOver = (e: DragEvent): void => {
    if (acceptsDrop(e)) this.zone.classList.add('drag-over');
  };

  private onDragLeave = (e: DragEvent): void => {
    if (e.relatedTarget === null) this.zone.classList.remove('drag-over'); // left the window
  };

  private onDrop = (e: DragEvent): void => {
    this.zone.classList.remove('drag-over');
    if (acceptsDrop(e) && e.dataTransfer) void this.handleDrop(e.dataTransfer.items);
  };

  private hiddenInput(attrs: Record<string, string | boolean>): HTMLInputElement {
    const input = h('input', { type: 'file', multiple: true, style: 'display:none', ...attrs });
    input.addEventListener('change', () => {
      const entries = Array.from(input.files ?? [], (file) => ({
        name: file.name,
        relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
        file,
      }));
      input.value = '';
      void this.addEntries(entries);
    });
    return input;
  }

  private async handleDrop(items: DataTransferItemList): Promise<void> {
    const { entries, rootHandle } = await resolveDroppedItems(items);
    if (rootHandle) appState.useSourceRoot(rootHandle);
    await this.addEntries(entries);
  }

  private async handleChooseFolder(): Promise<void> {
    if (isFileSystemAccessSupported()) {
      const picked = await pickDirectory();
      if (picked) {
        appState.useSourceRoot(picked.handle);
        await this.addEntries(picked.entries);
      }
      return;
    }
    this.folderInput.click();
  }

  /** The native picker where available (keeps handles for Overwrite), else the file input. */
  private async handleChooseFiles(): Promise<void> {
    if (!('showOpenFilePicker' in window)) {
      this.filesInput.click();
      return;
    }
    const entries = await pickFiles();
    if (entries) await this.addEntries(entries);
  }

  private async addEntries(found: DroppedEntry[]): Promise<void> {
    const entries = found.filter(isUsableSample);
    if (entries.length === 0) {
      this.notice.textContent = 'No supported audio files found.';
      return;
    }
    appState.adoptRootName(deriveRootName(entries));
    const fileEntries = await toFileEntries(entries);
    const before = appState.files.length;
    appState.addFiles(fileEntries);
    this.notice.textContent = appState.files.length === before ? 'Those files are already in the list.' : '';
  }
}

/** File drags only, and not while a dialog is open. */
function acceptsDrop(e: DragEvent): boolean {
  return Boolean(e.dataTransfer?.types.includes('Files')) && !document.querySelector('dialog[open]');
}
