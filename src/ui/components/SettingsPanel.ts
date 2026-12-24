import { h } from '../dom';
import { appState } from '../../app/state';
import { appEvents } from '../../app/events';
import { BITRATE_OPTIONS, WAV_SAMPLE_RATE_OPTIONS } from '../../audio/formats';
import { DEFAULT_SETTINGS, SETTINGS_RANGES } from '../../settings/defaults';
import { canOverwrite } from '../../fs/overwriteWriter';
import { isFileSystemAccessSupported } from '../../fs/capabilities';
import type { BitrateKbps } from '../../app/types';
import { NORMALIZE_PEAK_DB } from '../../audio/gain';
import { semitonesToSpeed } from '../../audio/speedResample';
import { matchingPreset, PRESETS, type Preset } from '../../settings/presets';

export class SettingsPanel {
  element: HTMLElement;
  private overwriteRow: HTMLElement;
  private presetSelect?: HTMLSelectElement;
  private resetButton: HTMLButtonElement;
  private unsubscribe: () => void;

  constructor() {
    this.element = h('div', { class: 'panel' });
    this.overwriteRow = renderOverwriteRow();
    this.resetButton = h('button', { onclick: () => this.resetToDefaults() }, ['Reset settings']);
    this.render();
    // Any individual change can make the settings match a preset, or stop matching one.
    this.unsubscribe = appEvents.on('settings-changed', ({ settings }) => {
      if (this.presetSelect) this.presetSelect.value = matchingPreset(settings)?.id ?? '';
      this.updateResetButton();
    });
  }

  destroy(): void {
    this.unsubscribe();
  }

  /** The file list changed: only the overwrite row depends on it. */
  refresh(): void {
    const row = renderOverwriteRow();
    this.overwriteRow.replaceWith(row);
    this.overwriteRow = row;
  }

  private resetToDefaults(): void {
    appState.updateSettings(DEFAULT_SETTINGS);
    this.overwriteRow = renderOverwriteRow();
    this.render();
    this.presetSelect?.focus(); // the reset button just disabled itself
  }

  private updateResetButton(): void {
    const keys = Object.keys(DEFAULT_SETTINGS) as Array<keyof typeof DEFAULT_SETTINGS>;
    this.resetButton.disabled = keys.every((key) => appState.settings[key] === DEFAULT_SETTINGS[key]);
  }

  private render(): void {
    const s = appState.settings;

    const el = h('div', { class: 'settings-grid' }, [
      field(
        'Silence threshold',
        sliderInput(
          'threshold',
          s.thresholdDb,
          SETTINGS_RANGES.thresholdDb,
          (v) => `${v} dB`,
          (v) => appState.updateSettings({ thresholdDb: v }),
        ),
      ),
      field(
        'Min silence duration (ms)',
        numberInput('minDuration', s.minDurationMs, SETTINGS_RANGES.minDurationMs, (v) =>
          appState.updateSettings({ minDurationMs: v }),
        ),
      ),
      field(
        'Padding (ms)',
        numberInput('padding', s.paddingMs, SETTINGS_RANGES.paddingMs, (v) =>
          appState.updateSettings({ paddingMs: v }),
        ),
      ),
      field(
        'Speed-up (semitones)',
        sliderInput(
          'speed',
          s.speedSemitones,
          SETTINGS_RANGES.speedSemitones,
          (v) => (v === 0 ? 'Off' : `+${v} st · ${semitonesToSpeed(v).toFixed(2)}x`),
          (v) => appState.updateSettings({ speedSemitones: v }),
        ),
        'Plays faster and higher, like a sped-up tape. +12 is an octave up and half the length.',
      ),
      field(
        'Fade at cuts (ms)',
        numberInput('fade', s.fadeMs, SETTINGS_RANGES.fadeMs, (v) => appState.updateSettings({ fadeMs: v })),
        "Fades each trimmed edge so a cut mid-waveform doesn't click. 0 is off.",
      ),
      field(
        'Sample rate (WAV/AIFF)',
        sampleRateSelect(s.wavSampleRateHz, (v) => appState.updateSettings({ wavSampleRateHz: v })),
        'Lower rates make smaller, duller files, because everything above half the rate is lost. Files already below the chosen rate keep their own.',
      ),
      field(
        'MP3 bitrate',
        bitrateSelect(s.bitrateKbps, (v) => appState.updateSettings({ bitrateKbps: v })),
        'MP3 files only. Lower bitrates make smaller files with more compression artifacts.',
      ),
    ]);

    const checkboxes = h('div', { class: 'settings-grid' }, [
      checkboxRow('Preserve stereo', s.preserveStereo, 'Turn off to convert to mono.', (checked) =>
        appState.updateSettings({ preserveStereo: checked }),
      ),
      checkboxRow(
        'Preserve bit depth',
        s.preserveBitDepth,
        'Keeps the source format, such as 24-bit or 32-bit float, if your device can read it. When off, WAV and AIFF are written as 16-bit, except files that would clip, which are written as 32-bit float.',
        (checked) => appState.updateSettings({ preserveBitDepth: checked }),
      ),
      checkboxRow(
        'Normalize',
        s.normalize,
        `Scales each file so its loudest peak is ${NORMALIZE_PEAK_DB} dBFS. Quiet files get louder, and float files that peak over full scale get quieter.`,
        (checked) => appState.updateSettings({ normalize: checked }),
      ),
      this.overwriteRow,
    ]);

    this.presetSelect = presetSelect(matchingPreset(s)?.id, (preset) => {
      appState.updateSettings(preset.settings);
      this.render(); // the controls below show the preset's values
    });
    const preset = field(
      'Preset',
      this.presetSelect,
      'Sets stereo, bit depth, sample rate, and MP3 bitrate. Other settings stay as they are.',
    );

    preset.classList.add('preset-field');
    this.updateResetButton();
    this.element.replaceChildren(
      h('div', { class: 'panel-header' }, [h('h2', {}, ['Settings']), this.resetButton]),
      preset,
      el,
      checkboxes,
    );
  }
}

function field(labelText: string, input: HTMLElement, helpText?: string): HTMLElement {
  // Sliders come wrapped with their readout; the label belongs to the control itself.
  const control = input.matches('input, select') ? input : input.querySelector('input')!;
  const helpId = `${control.id}-help`;
  if (helpText) control.setAttribute('aria-describedby', helpId);
  return h('div', { class: 'field' }, [
    h('label', { for: control.id }, [labelText]),
    input,
    helpText ? h('small', { class: 'muted', id: helpId }, [helpText]) : null,
  ]);
}

function numberInput(
  id: string,
  value: number,
  range: { min: number; max: number; step: number },
  onChange: (value: number) => void,
): HTMLElement {
  const input = h('input', {
    type: 'number',
    id,
    min: range.min,
    max: range.max,
    step: range.step,
    value: String(value),
  });
  let current = value;
  input.addEventListener('change', () => {
    // Show what is actually used: whole numbers in range, or the last good value if it isn't a number.
    if (Number.isFinite(input.valueAsNumber)) {
      current = Math.min(range.max, Math.max(range.min, Math.round(input.valueAsNumber)));
    }
    input.value = String(current);
    onChange(current);
  });
  return input;
}

/** Range slider with a monospace readout; fires on every input tick so trim handles track it live. */
function sliderInput(
  id: string,
  value: number,
  range: { min: number; max: number; step: number },
  format: (value: number) => string,
  onChange: (value: number) => void,
): HTMLElement {
  const input = h('input', {
    type: 'range',
    id,
    min: range.min,
    max: range.max,
    step: range.step,
    value: String(value),
  });
  input.setAttribute('aria-valuetext', format(value));
  const readout = h('span', { class: 'readout' }, [format(value)]);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    readout.textContent = format(v);
    input.setAttribute('aria-valuetext', format(v));
    onChange(v);
  });
  return h('div', { class: 'slider-row' }, [input, readout]);
}

function presetSelect(currentId: string | undefined, onChange: (preset: Preset) => void): HTMLSelectElement {
  const select = h('select', { id: 'preset' }, [
    h('option', { value: '', selected: currentId === undefined, disabled: true }, ['Custom']),
    ...PRESETS.map((preset) => h('option', { value: preset.id, selected: preset.id === currentId }, [preset.label])),
  ]);
  select.value = currentId ?? '';
  select.addEventListener('change', () => {
    const preset = PRESETS.find((p) => p.id === select.value);
    if (preset) onChange(preset);
  });
  return select;
}

function bitrateSelect(value: BitrateKbps, onChange: (v: BitrateKbps) => void): HTMLElement {
  const select = h(
    'select',
    { id: 'mp3-bitrate' },
    BITRATE_OPTIONS.map((kbps) => h('option', { value: String(kbps), selected: kbps === value }, [`${kbps} kbps`])),
  );
  select.addEventListener('change', () => onChange(Number(select.value) as BitrateKbps));
  return select;
}

function sampleRateSelect(value: number | null, onChange: (v: number | null) => void): HTMLElement {
  const select = h('select', { id: 'sample-rate' }, [
    h('option', { value: '', selected: value === null }, ['Original']),
    ...WAV_SAMPLE_RATE_OPTIONS.map((hz) =>
      h('option', { value: String(hz), selected: hz === value }, [`${hz / 1000} kHz`]),
    ),
  ]);
  select.addEventListener('change', () => onChange(select.value === '' ? null : Number(select.value)));
  return select;
}

function checkboxRow(
  labelText: string,
  checked: boolean,
  helpText: string,
  onChange: (checked: boolean) => void,
): HTMLElement {
  const id = labelText.toLowerCase().replaceAll(' ', '-');
  const checkbox = h('input', { type: 'checkbox', id, checked, 'aria-describedby': `${id}-help` });
  checkbox.addEventListener('change', () => onChange(checkbox.checked));
  return h('div', { class: 'checkbox-row' }, [
    checkbox,
    h('label', { for: id }, [labelText]),
    h('small', { id: `${id}-help` }, [helpText]),
  ]);
}

/** Disables a checkbox row, with `reason` as a tooltip so hovering explains why. */
function disableRow(row: HTMLElement, reason: string): HTMLElement {
  row.querySelector('input')!.disabled = true;
  row.title = reason;
  return row;
}

function renderOverwriteRow(): HTMLElement {
  const anyOverwritable = appState.files.some(canOverwrite);
  const helpText = anyOverwritable
    ? 'Replaces WAV, AIFF, and MP3 sources in place. Other formats are saved as new WAV files.'
    : isFileSystemAccessSupported()
      ? 'Only WAV, AIFF, and MP3 sources can be overwritten. Other formats are saved as new WAV files.'
      : "This browser can't overwrite files. Use Chrome or Edge.";
  const row = checkboxRow('Overwrite original', appState.settings.overwrite, helpText, (checked) =>
    appState.updateSettings({ overwrite: checked }),
  );
  return anyOverwritable ? row : disableRow(row, helpText);
}
