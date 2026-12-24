import type { FileEntry } from './types';

export interface FileSort {
  key: 'name' | 'size';
  descending: boolean;
}

/** Numeric, so "kick 2" comes before "kick 10". */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function sortFiles(files: FileEntry[], { key, descending }: FileSort): FileEntry[] {
  const byName = (a: FileEntry, b: FileEntry) => collator.compare(a.relativePath, b.relativePath);
  const compare = key === 'name' ? byName : (a: FileEntry, b: FileEntry) => a.size - b.size || byName(a, b);
  return [...files].sort((a, b) => (descending ? compare(b, a) : compare(a, b)));
}
