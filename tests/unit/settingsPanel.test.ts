// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { SettingsPanel } from '../../src/ui/components/SettingsPanel';
import { appState } from '../../src/app/state';
import { DEFAULT_SETTINGS } from '../../src/settings/defaults';

describe('SettingsPanel preset select', () => {
  it('applies a preset and tracks whether later edits still match one', () => {
    appState.updateSettings(DEFAULT_SETTINGS);
    const panel = new SettingsPanel();
    const select = () => panel.element.querySelector<HTMLSelectElement>('#preset')!;
    expect(select().value).toBe('standard');

    select().value = 'tiny';
    select().dispatchEvent(new Event('change'));
    expect(appState.settings).toMatchObject({ preserveStereo: false, wavSampleRateHz: 11025, bitrateKbps: 64 });
    expect(select().value).toBe('tiny');

    appState.updateSettings({ wavSampleRateHz: 8000 });
    expect(select().value).toBe(''); // Custom
    appState.updateSettings({ wavSampleRateHz: 11025 });
    expect(select().value).toBe('tiny');
    panel.destroy();
  });
});

describe('SettingsPanel inputs', () => {
  it('shows the value it actually uses after an out-of-range, fractional or blank entry', () => {
    appState.updateSettings(DEFAULT_SETTINGS);
    const panel = new SettingsPanel();
    const input = panel.element.querySelector<HTMLInputElement>('#padding')!;
    const enter = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('change'));
      return [input.value, appState.settings.paddingMs];
    };
    expect(enter('99999')).toEqual(['1000', 1000]);
    expect(enter('-5')).toEqual(['0', 0]);
    expect(enter('12.7')).toEqual(['13', 13]);
    expect(enter('')).toEqual(['13', 13]);
    panel.destroy();
  });

  it('resets every setting, and only offers to when one differs', () => {
    appState.updateSettings({ ...DEFAULT_SETTINGS, speedSemitones: 12, overwrite: true });
    const panel = new SettingsPanel();
    const reset = panel.element.querySelector<HTMLButtonElement>('.panel-header button')!;
    expect(reset.disabled).toBe(false);
    reset.click();
    expect(appState.settings).toEqual(DEFAULT_SETTINGS);
    expect(panel.element.querySelector<HTMLInputElement>('#speed')!.value).toBe('0');
    expect(reset.disabled).toBe(true);
    panel.destroy();
  });
});

describe('SettingsPanel labels', () => {
  it('ties every control to a label and to help text that exists', () => {
    const panel = new SettingsPanel();
    const controls = Array.from(panel.element.querySelectorAll('input, select'));
    expect(controls).toHaveLength(12);
    expect(new Set(controls.map((c) => c.id)).size).toBe(controls.length);
    for (const control of controls) {
      expect(panel.element.querySelector(`label[for="${control.id}"]`), control.id).not.toBeNull();
      const helpId = control.getAttribute('aria-describedby');
      if (helpId) expect(panel.element.querySelector(`[id="${helpId}"]`), helpId).not.toBeNull();
    }
    panel.destroy();
  });
});
