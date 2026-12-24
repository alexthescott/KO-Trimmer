import type { SampleFormat } from '../audio/sampleFormat';
import type { BITRATE_OPTIONS } from '../audio/formats';

export type BitrateKbps = (typeof BITRATE_OPTIONS)[number];

export interface ProcessingSettings {
  thresholdDb: number;
  minDurationMs: number;
  paddingMs: number;
  preserveStereo: boolean;
  /** Keep the source's bit depth (e.g. 32-bit float) instead of writing 16-bit WAV/AIFF. */
  preserveBitDepth: boolean;
  /** MP3 output only. */
  bitrateKbps: BitrateKbps;
  /** WAV/AIFF output only: max sample rate (only ever lowers it); null = keep original. */
  wavSampleRateHz: number | null;
  /** Tape-style speed-up as a pitch rise in semitones; 0 = off. Speed = 2^(semitones/12). */
  speedSemitones: number;
  /** Fade length at each trimmed edge (an untrimmed edge is left alone); 0 = off. */
  fadeMs: number;
  /** Scale each file's peak to NORMALIZE_PEAK_DB. */
  normalize: boolean;
  overwrite: boolean;
}

/** Sample positions, end exclusive. */
export interface SampleRange {
  start: number;
  end: number;
}

export interface SilenceRegion {
  start: number;
  end: number;
  duration: number;
}

export type FileStatus = 'queued' | 'processing' | 'done' | 'error' | 'skipped';

export type ProcessingStage = 'decode' | 'trim' | 'downmix' | 'speedup' | 'resample' | 'encode';

export interface ProcessStats {
  originalBytes: number;
  outputBytes: number;
  originalDurationSec: number;
  outputDurationSec: number;
  exceedsKoIILength: boolean;
  /** Integer output would have clipped, so 32-bit float was written instead. */
  keptFloatToAvoidClipping: boolean;
  /** Nothing was cut: detection found only silence, or no audio to keep (the warning says which). */
  notTrimmed?: boolean;
  /** Set for WAV output when the source bit depth is known. */
  sourceFormat?: SampleFormat;
  outputFormat?: SampleFormat;
}

export interface FileEntry {
  id: string;
  name: string;
  relativePath: string;
  size: number;
  fileHandle?: FileSystemFileHandle;
  file: File;
  status: FileStatus;
  error?: string;
  warning?: string;
  /** The source file on disk was replaced, so `file` can no longer be read. */
  overwritten?: boolean;
  outputName?: string;
  stats?: ProcessStats;
  stage?: ProcessingStage;
  /** Bit depth read from the file header; undefined for lossy/unknown formats. */
  sourceFormat?: SampleFormat;
  /** Native sample rate from the header; decode runs at this rate instead of the device's. */
  sourceSampleRate?: number;
  /** Manually dragged trim points in source samples (end exclusive); overrides auto-detect. */
  manualTrim?: SampleRange;
}
