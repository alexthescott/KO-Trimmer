import { h } from '../dom';
import { appState } from '../../app/state';
import { appEvents } from '../../app/events';
import { getDecoded } from '../../app/decodedCache';
import { errorMessage } from '../../app/errors';
import { extensionOf } from '../../app/fileNames';
import type { FileEntry } from '../../app/types';
import type { RenderInput } from '../../audio/pipeline';
import { frameCount, type PcmAudio } from '../../audio/channels';
import { outputContainerFor, type OutputContainer } from '../../audio/outputContainer';
import { Viewport } from './waveform/Viewport';
import { PreviewRenderer, type ProcessedPreview } from './waveform/PreviewRenderer';
import { trimInfoText, sizeSummaryText } from './waveform/readouts';
import { TrimState, type TrimHandle } from './waveform/TrimState';
import { PreviewPlayback, type PlaybackTarget } from './waveform/PreviewPlayback';
import {
  dimOutside,
  drawHandle,
  drawFocusMarker,
  drawPlayhead,
  drawWave,
  LayeredCanvas,
  readColors,
  waveformOf,
  type WaveColors,
  type Waveform,
} from './waveform/draw';

const HANDLE_HIT_PX = 8;
/** Fingers need a bigger target: 44 px across. */
const HANDLE_HIT_TOUCH_PX = 22;
const ZOOM_IN_FACTOR = 0.8;
const ZOOM_OUT_FACTOR = 1.25;
const ZOOM_BUTTON_FACTOR = 2;
/** Fingers closer than this zoom wildly for a tiny movement. */
const MIN_PINCH_PX = 24;
const NO_FILE_TEXT = 'Add samples to see their waveforms and trim points.';
/** Shift-nudges move this many times further than a plain nudge (one screen pixel). */
const COARSE_NUDGE = 10;
const KEYBOARD_HELP =
  'Trim handles. Press [ or ] to pick the start or end handle, left and right arrows to move it (Shift for bigger steps), and R to reset to auto.';

/** Everything known about the shown file once it has decoded; all set together. */
interface LoadedFile {
  audio: PcmAudio;
  original: Waveform;
  trim: TrimState;
  container: OutputContainer;
}

/**
 * Before/after waveform with draggable trim handles, zoom/pan and live
 * preview playback — port of the JUCE KOTrimmer's WaveformEditor.
 * Dragged handles are stored per file as FileEntry.manualTrim, which the
 * batch pipeline then uses in place of auto-detection.
 */
export class WaveformEditor {
  element: HTMLElement;

  private file?: FileEntry;
  private loadToken = 0;
  private loaded?: LoadedFile;
  private viewport = new Viewport();
  private processed?: ProcessedPreview;
  private preview: PreviewRenderer;

  private drag?: TrimHandle;
  /** Pointers currently down on the waveform, by id: one pans or moves a handle, two pinch-zoom. */
  private pointers = new Map<number, { x: number; y: number }>();
  /** A tap on a handle, or a scroll that starts on one, must not turn auto trim into a manual one. */
  private dragMoved = false;
  /** Pointer-to-handle distance at grab time (CSS px), kept so the handle doesn't jump to the finger. */
  private dragOffsetPx = 0;
  /** The handle keyboard nudges move: the last one picked with [ / ] or grabbed with the pointer. */
  private activeHandle: TrimHandle = 'start';
  private playback = new PreviewPlayback({
    onStateChange: () => {
      this.updateButtons();
      this.draw();
    },
    onFrame: () => {
      if (!this.drawPlayheads()) this.draw();
    },
  });

  private titleEl: HTMLElement;
  private sizeEl: HTMLElement;
  private trimInfoEl: HTMLElement;
  private placeholderEl: HTMLElement;
  private bodyEl: HTMLElement;
  private originalCanvas: HTMLCanvasElement;
  private processedCanvas: HTMLCanvasElement;
  private originalLayer: LayeredCanvas;
  private processedLayer: LayeredCanvas;
  private colors?: WaveColors;
  private playOriginalButton: HTMLButtonElement;
  private playProcessedButton: HTMLButtonElement;
  private resetTrimButton: HTMLButtonElement;
  private resizeObserver: ResizeObserver;
  private darkScheme: MediaQueryList;
  private redraw = (): void => this.draw();
  private unsubscribers: Array<() => void> = [];

  constructor() {
    this.titleEl = h('h2', {}, ['Preview']);
    this.sizeEl = h('span', { class: 'readout' });
    this.trimInfoEl = h('div', { class: 'readout muted' });
    this.placeholderEl = h('p', { class: 'muted' }, [NO_FILE_TEXT]);

    this.originalCanvas = h('canvas', {
      class: 'wave-canvas wave-original',
      tabindex: '0',
      role: 'slider',
      'aria-label': 'Trim points',
      'aria-description': KEYBOARD_HELP,
    });
    this.processedCanvas = h('canvas', {
      class: 'wave-canvas wave-processed',
      role: 'img',
      'aria-label': 'Processed waveform',
    });
    this.originalLayer = new LayeredCanvas(this.originalCanvas);
    this.processedLayer = new LayeredCanvas(this.processedCanvas);

    this.playOriginalButton = h('button', { onclick: () => void this.togglePlay('original') }, ['Play original']);
    this.playProcessedButton = h('button', { onclick: () => void this.togglePlay('processed') }, ['Play processed']);
    this.resetTrimButton = h('button', { onclick: () => this.revertToAutoTrim() }, ['Reset trim']);

    this.bodyEl = h('div', { class: 'wave-body', style: 'display:none' }, [
      h('div', { class: 'wave-label' }, ['Original']),
      this.originalCanvas,
      this.trimInfoEl,
      h('div', { class: 'wave-label' }, ['Processed']),
      this.processedCanvas,
      h('div', { class: 'wave-controls' }, [
        this.playOriginalButton,
        this.playProcessedButton,
        this.resetTrimButton,
        h('span', { class: 'zoom-buttons' }, [
          h('button', { 'aria-label': 'Zoom out', onclick: () => this.zoomAtHandle(ZOOM_BUTTON_FACTOR) }, ['−']),
          h('button', { 'aria-label': 'Zoom in', onclick: () => this.zoomAtHandle(1 / ZOOM_BUTTON_FACTOR) }, ['+']),
        ]),
        h('small', { class: 'muted' }, [
          h('span', { class: 'fine-pointer' }, [
            'Drag a handle to trim, or double-click it to reset. Scroll to zoom, drag the waveform to pan. Space plays. With the waveform focused, [ and ] pick a handle and ← → move it.',
          ]),
          h('span', { class: 'coarse-pointer' }, [
            'Drag a handle to trim. Pinch or use − and + to zoom in, then drag the waveform sideways to pan.',
          ]),
        ]),
      ]),
    ]);

    this.element = h('div', { class: 'panel waveform-editor' }, [
      h('div', { class: 'panel-header' }, [this.titleEl, this.sizeEl]),
      this.placeholderEl,
      this.bodyEl,
    ]);

    this.preview = new PreviewRenderer(
      () => this.previewInput(),
      (processed) => {
        this.processed = processed;
        this.updateReadouts();
        this.draw();
      },
    );

    this.bindCanvasEvents();
    this.resizeObserver = new ResizeObserver(() => this.draw());
    // Waveform colours come from CSS tokens, which change with the system theme.
    this.darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
    this.darkScheme.addEventListener('change', this.redraw);
    this.resizeObserver.observe(this.originalCanvas);
    this.resizeObserver.observe(this.processedCanvas);

    this.unsubscribers.push(
      appEvents.on('settings-changed', () => this.onSettingsChanged()),
      appEvents.on('files-changed', ({ files }) => {
        if (!this.file) return;
        const current = files.find((f) => f.id === this.file!.id);
        if (!current) void this.show(undefined);
        else this.file = current;
      }),
      appEvents.on('file-updated', ({ file }) => {
        if (this.file?.id === file.id) this.file = file;
      }),
    );
  }

  get hasFile(): boolean {
    return this.loaded !== undefined;
  }

  async show(file: FileEntry | undefined): Promise<void> {
    this.stop();
    this.preview.cancel();
    const token = ++this.loadToken;
    this.file = file;
    this.loaded = undefined;
    this.processed = undefined;

    if (!file) {
      this.titleEl.textContent = 'Preview';
      this.titleEl.classList.remove('file-name');
      this.sizeEl.textContent = '';
      this.showPlaceholder(NO_FILE_TEXT);
      return;
    }

    this.titleEl.textContent = file.relativePath;
    this.titleEl.classList.add('file-name');
    this.sizeEl.textContent = '';
    this.showPlaceholder('Decoding…');

    let audio: PcmAudio;
    try {
      audio = await getDecoded(file);
    } catch (err) {
      if (token === this.loadToken) {
        this.showPlaceholder(`Couldn't decode: ${errorMessage(err)}`);
      }
      return;
    }
    if (token !== this.loadToken) return;

    this.loaded = {
      audio,
      original: waveformOf(audio.channels),
      trim: new TrimState(audio, appState.settings, file.manualTrim),
      container: outputContainerFor(extensionOf(file.name)),
    };
    this.pointers.clear();
    this.viewport.reset(this.loaded.trim.frames, audio.sampleRate);

    this.placeholderEl.style.display = 'none';
    this.bodyEl.style.display = '';
    this.updateReadouts();
    this.draw();
    this.preview.schedule(0);
  }

  /** Space-bar behaviour: stop if anything is playing, else play the processed preview. */
  toggleDefaultPlayback(): void {
    if (this.playback.target) this.stop();
    else void this.togglePlay('processed');
  }

  stop(): void {
    this.playback.stop();
  }

  destroy(): void {
    this.stop();
    this.resizeObserver.disconnect();
    this.darkScheme.removeEventListener('change', this.redraw);
    this.preview.cancel();
    this.unsubscribers.forEach((u) => u());
  }

  private showPlaceholder(text: string): void {
    this.placeholderEl.textContent = text;
    this.placeholderEl.style.display = '';
    this.bodyEl.style.display = 'none';
  }

  // ---- trim ---------------------------------------------------------------

  private onSettingsChanged(): void {
    if (!this.loaded) return;
    this.loaded.trim.redetect(appState.settings);
    this.updateReadouts();
    this.draw();
    this.preview.schedule();
  }

  private commitManualTrim(): void {
    if (!this.file || !this.loaded) return;
    this.loaded.trim.commitManual();
    appState.updateFile(this.file.id, { manualTrim: this.loaded.trim.range });
    this.updateReadouts();
    this.preview.schedule(0);
  }

  private revertToAutoTrim(): void {
    if (!this.file || !this.loaded) return;
    this.loaded.trim.revertToAuto();
    appState.updateFile(this.file.id, { manualTrim: undefined });
    this.updateReadouts();
    this.draw();
    this.preview.schedule(0);
  }

  private previewInput(): RenderInput | undefined {
    if (!this.loaded) return undefined;
    const { audio, trim, container } = this.loaded;
    return { ...audio, bounds: trim.range, container, settings: appState.settings };
  }

  // ---- playback -----------------------------------------------------------

  private async togglePlay(target: PlaybackTarget): Promise<void> {
    if (this.playback.target === target) {
      this.stop();
      return;
    }
    const audio = await this.audioFor(target);
    if (audio) this.playback.start(target, audio);
  }

  /** The original audio, or the processed preview once its pending render is done. */
  private async audioFor(target: PlaybackTarget): Promise<PcmAudio | undefined> {
    if (!this.loaded) return undefined;
    if (target === 'original') return this.loaded.audio;
    await this.preview.flush();
    return this.processed;
  }

  private updateButtons(): void {
    const target = this.playback.target;
    this.playOriginalButton.textContent = target === 'original' ? 'Stop' : 'Play original';
    this.playProcessedButton.textContent = target === 'processed' ? 'Stop' : 'Play processed';
    this.playOriginalButton.classList.toggle('active', target === 'original');
    this.playProcessedButton.classList.toggle('active', target === 'processed');
  }

  // ---- readouts -----------------------------------------------------------

  private updateReadouts(): void {
    if (!this.loaded || !this.file) return;
    const { audio, trim, container } = this.loaded;
    const input = {
      file: this.file,
      container,
      sampleRate: audio.sampleRate,
      channelCount: audio.channels.length,
      totalFrames: trim.frames,
      trim: trim.range,
      isManual: trim.isManual,
      autoWarning: trim.autoWarning,
      processedPeak: this.processed?.peak,
      settings: appState.settings,
    };
    this.trimInfoEl.textContent = trimInfoText(input);
    this.sizeEl.textContent = sizeSummaryText(input);
    this.resetTrimButton.disabled = !trim.isManual;
    this.updateSliderValue();
  }

  /** Reports the active handle to screen readers, which can't see it on the canvas. */
  private updateSliderValue(): void {
    if (!this.loaded) return;
    const { audio, trim } = this.loaded;
    const seconds = (frames: number) => (frames / audio.sampleRate).toFixed(3);
    const value = seconds(trim.range[this.activeHandle]);
    this.originalCanvas.setAttribute('aria-valuemin', '0');
    this.originalCanvas.setAttribute('aria-valuemax', seconds(trim.frames));
    this.originalCanvas.setAttribute('aria-valuenow', value);
    this.originalCanvas.setAttribute('aria-valuetext', `${this.activeHandle} ${value} seconds`);
  }

  // ---- pointer input ------------------------------------------------------

  /** 0..1 position of a pointer across the original canvas. */
  private pointerProportion(clientX: number): number {
    const rect = this.originalCanvas.getBoundingClientRect();
    return (clientX - rect.left) / Math.max(1, rect.width);
  }

  /** The handle within `hitPx` of the pointer, if any. */
  private hitTestHandle(clientX: number, hitPx = HANDLE_HIT_PX): TrimHandle | undefined {
    if (!this.loaded) return undefined;
    const { start, end } = this.loaded.trim.range;
    const width = this.originalCanvas.getBoundingClientRect().width;
    const x = this.pointerProportion(clientX) * width;
    const startDist = Math.abs(x - this.viewport.proportionOf(start) * width);
    const endDist = Math.abs(x - this.viewport.proportionOf(end) * width);
    if (Math.min(startDist, endDist) > hitPx) return undefined;
    return startDist <= endDist ? 'start' : 'end';
  }

  private bindCanvasEvents(): void {
    const canvas = this.originalCanvas;

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.loaded || e.button !== 0) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      canvas.setPointerCapture(e.pointerId);
      if (this.pointers.size > 1) {
        // A second finger means zoom, so the first one's handle stays where it got to.
        this.finishDrag();
        return;
      }
      this.drag = this.hitTestHandle(e.clientX, e.pointerType === 'touch' ? HANDLE_HIT_TOUCH_PX : HANDLE_HIT_PX);
      this.dragMoved = false;
      if (this.drag) {
        this.activeHandle = this.drag;
        const rect = canvas.getBoundingClientRect();
        const handleX = this.viewport.proportionOf(this.loaded.trim.range[this.drag]) * rect.width;
        this.dragOffsetPx = e.clientX - rect.left - handleX;
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.loaded) return;
      if (!this.drag) {
        if (this.pointers.has(e.pointerId)) this.panOrPinch(e);
        else canvas.style.cursor = this.hitTestHandle(e.clientX) ? 'ew-resize' : 'default';
        return;
      }
      this.dragMoved = true;
      this.loaded.trim.moveHandle(
        this.drag,
        this.viewport.sampleAt(this.pointerProportion(e.clientX - this.dragOffsetPx)),
      );
      this.updateReadouts();
      this.draw();
    });

    const endDrag = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      this.finishDrag();
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    canvas.addEventListener('dblclick', (e) => {
      if (!this.loaded) return;
      if (this.hitTestHandle(e.clientX)) {
        this.revertToAutoTrim();
      } else {
        this.viewport.reset();
        this.draw();
      }
    });

    canvas.addEventListener('wheel', (e) => this.handleWheel(e), { passive: false });
    canvas.addEventListener('keydown', (e) => this.handleKeyDown(e));
    canvas.addEventListener('focus', () => this.draw());
    canvas.addEventListener('blur', () => this.draw());
  }

  private finishDrag(): void {
    if (!this.drag) return;
    this.drag = undefined;
    if (this.dragMoved) this.commitManualTrim();
  }

  /** Follows one pointer to pan, or two to zoom around their midpoint and pan with it. */
  private panOrPinch(e: PointerEvent): void {
    const width = Math.max(1, this.originalCanvas.getBoundingClientRect().width);
    const before = pinchShape([...this.pointers.values()]);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = pinchShape([...this.pointers.values()]);
    this.viewport.shift((before.x - after.x) / width);
    if (this.pointers.size > 1) this.viewport.zoom(this.pointerProportion(after.x), before.spread / after.spread);
    this.draw();
  }

  /** Zooms around the active trim handle, or the middle of the view when that's off-screen. */
  private zoomAtHandle(factor: number): void {
    if (!this.loaded) return;
    const at = this.viewport.proportionOf(this.loaded.trim.range[this.activeHandle]);
    this.viewport.zoom(at >= 0 && at <= 1 ? at : 0.5, factor);
    this.draw();
  }

  /** Keyboard trim: [ / ] pick a handle, arrows nudge it by one screen pixel of the current zoom, R reverts. */
  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.loaded || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '[' || e.key === ']') {
      this.activeHandle = e.key === '[' ? 'start' : 'end';
      this.updateSliderValue();
      this.draw();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const pixelFrames = this.viewport.range / Math.max(1, this.originalCanvas.getBoundingClientRect().width);
      const step = Math.max(1, Math.round(pixelFrames)) * (e.shiftKey ? COARSE_NUDGE : 1);
      this.loaded.trim.nudgeHandle(this.activeHandle, e.key === 'ArrowLeft' ? -step : step);
      this.loaded.trim.commitManual();
      if (this.file) appState.updateFile(this.file.id, { manualTrim: this.loaded.trim.range });
      this.updateReadouts();
      this.draw();
      this.preview.schedule(); // debounced: key repeat shouldn't render every step
    } else if (e.key === 'r' || e.key === 'R') {
      this.revertToAutoTrim();
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation(); // keep MainView's shortcuts out of it
  }

  private handleWheel(e: WheelEvent): void {
    if (!this.loaded) return;
    e.preventDefault();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      this.viewport.pan(e.deltaX !== 0 ? e.deltaX : e.deltaY);
    } else {
      this.viewport.zoom(this.pointerProportion(e.clientX), e.deltaY < 0 ? ZOOM_IN_FACTOR : ZOOM_OUT_FACTOR);
    }
    this.draw();
  }

  // ---- drawing ------------------------------------------------------------

  /** Full repaint: both static layers (waveforms, trim dimming, handles), then the playheads. */
  private draw(): void {
    if (!this.loaded) return;
    const { original, trim } = this.loaded;
    const { start, end } = trim.range;
    const colors = (this.colors = readColors(this.element));

    this.originalLayer.paint((ctx, dpr) => {
      const width = ctx.canvas.width;
      drawWave(ctx, original, this.viewport, colors.wave);
      const xStart = this.viewport.proportionOf(start) * width;
      const xEnd = this.viewport.proportionOf(end) * width;
      dimOutside(ctx, xStart, xEnd, colors.dim);
      drawHandle(ctx, xStart, dpr, colors.success);
      drawHandle(ctx, xEnd, dpr, colors.danger);
      if (document.activeElement === this.originalCanvas) {
        drawFocusMarker(ctx, this.activeHandle === 'start' ? xStart : xEnd, dpr, colors.accent);
      }
    });
    const processed = this.processed;
    this.processedLayer.paint((ctx) => {
      if (processed) drawWave(ctx, processed.wave, { start: 0, end: frameCount(processed.channels) }, colors.wave);
    });
    this.drawPlayheads();
  }

  /** Per-frame update while playing: blits the cached layers and draws the playhead; false if a layer is stale. */
  private drawPlayheads(): boolean {
    if (!this.loaded || !this.colors) return false;
    const { accent } = this.colors;
    const { trim } = this.loaded;
    const target = this.playback.target;
    const progress = this.playback.progress;
    const top = this.originalLayer.overlay((ctx, dpr) => {
      if (target !== 'original') return;
      drawPlayhead(ctx, this.viewport.proportionOf(progress * trim.frames) * ctx.canvas.width, dpr, accent);
    });
    const bottom = this.processedLayer.overlay((ctx, dpr) => {
      if (target === 'processed' && this.processed) drawPlayhead(ctx, progress * ctx.canvas.width, dpr, accent);
    });
    return top && bottom;
  }
}

/** Midpoint of the pointers, and the distance between the first two (floored, and constant for one). */
function pinchShape(points: Array<{ x: number; y: number }>): { x: number; spread: number } {
  const [a, b = a] = points;
  return { x: (a.x + b.x) / 2, spread: Math.max(MIN_PINCH_PX, Math.hypot(a.x - b.x, a.y - b.y)) };
}
