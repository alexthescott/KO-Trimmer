import { describe, it, expect, beforeEach } from 'vitest';
import { appState } from '../../src/app/state';
import type { FileEntry } from '../../src/app/types';
import { DEFAULT_SETTINGS } from '../../src/settings/defaults';
import { isUsableSample } from '../../src/fs/dragDropEntries';

const entry = (name: string, extra: Partial<FileEntry> = {}): FileEntry => ({
  id: name,
  name,
  relativePath: name,
  size: 1000,
  file: new File([], name),
  status: 'queued',
  ...extra,
});
const statuses = () => Object.fromEntries(appState.files.map((f) => [f.name, f.status]));

describe('appState', () => {
  beforeEach(() => {
    appState.clearFiles();
    appState.updateSettings(DEFAULT_SETTINGS);
    appState.sort = { key: 'name', descending: false };
  });

  it('lists files in natural name order, and re-sorts by size or in reverse', () => {
    appState.addFiles([entry('kick 10.wav', { size: 1 }), entry('kick 2.wav', { size: 3 })]);
    appState.addFiles([entry('Kick 1.wav', { size: 2 })]);
    const names = () => appState.files.map((f) => f.name);
    expect(names()).toEqual(['Kick 1.wav', 'kick 2.wav', 'kick 10.wav']);
    appState.sortBy('size');
    expect(names()).toEqual(['kick 10.wav', 'Kick 1.wav', 'kick 2.wav']);
    appState.sortBy('size');
    expect(names()).toEqual(['kick 2.wav', 'Kick 1.wav', 'kick 10.wav']);
  });

  it('after a stopped run, leaves only the unfinished files to process', () => {
    appState.setFiles([
      entry('done.wav', { status: 'done' }),
      entry('replaced.wav', { status: 'done', overwritten: true }),
      entry('skipped.wav', { status: 'skipped' }),
      entry('bad.wav', { status: 'error', error: 'x' }),
    ]);
    appState.settleRun(true);
    expect(statuses()).toEqual({ 'done.wav': 'done', 'skipped.wav': 'queued', 'bad.wav': 'error' });
    expect(appState.startRun().map((f) => [f.name, f.status, f.error])).toEqual([
      ['skipped.wav', 'queued', undefined],
      ['bad.wav', 'queued', undefined],
    ]);
  });

  it('after a completed run, keeps just the failures', () => {
    appState.setFiles([entry('done.wav', { status: 'done' }), entry('bad.wav', { status: 'error' })]);
    appState.settleRun(false);
    expect(statuses()).toEqual({ 'bad.wav': 'error' });
    appState.setFiles([entry('done.wav', { status: 'done' })]);
    appState.settleRun(false);
    expect(appState.files).toEqual([]);
  });

  it('queues finished files again when a setting or their trim changes', () => {
    appState.setFiles([entry('a.wav', { status: 'done' }), entry('b.wav', { status: 'done' })]);
    appState.updateFile('a.wav', { manualTrim: { start: 0, end: 5 } });
    expect(statuses()).toEqual({ 'a.wav': 'queued', 'b.wav': 'done' });
    appState.updateSettings({ paddingMs: 50 });
    expect(statuses()).toEqual({ 'a.wav': 'queued', 'b.wav': 'queued' });
  });
});

describe('isUsableSample', () => {
  it('drops non-audio files and earlier output from a folder input', () => {
    const usable = (path: string) => isUsableSample({ name: path.split('/').pop()!, relativePath: path });
    expect(['kit/a.wav', 'kit/b.AIFF'].map(usable)).toEqual([true, true]);
    expect(['kit/.DS_Store', 'kit/cover.jpg', 'kit/kit_trimmed/a.wav'].map(usable)).toEqual([false, false, false]);
  });
});
