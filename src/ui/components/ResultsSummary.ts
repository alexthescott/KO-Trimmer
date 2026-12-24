import { h } from '../dom';
import { formatBytes, formatSizeChange, plural } from '../format';
import { KO_II_MAX_DURATION_SEC } from '../../audio/naming';
import type { BatchSummary } from '../../app/processBatch';

/**
 * A single consolidated "done" surface: results, errors, and KO-II
 * warnings in one place. Shown inside the results dialog.
 */
export function renderResultsSummary(summary: BatchSummary, outputDescription: string): HTMLElement {
  const rows: HTMLElement[] = [h('p', {}, [`Processed: ${summary.processedCount}`])];
  if (summary.skippedCount > 0) rows.push(h('p', {}, [`Not processed: ${summary.skippedCount}`]));
  if (summary.errorCount > 0) {
    rows.push(h('p', { style: 'color:var(--danger)' }, [`Failed: ${summary.errorCount}`]));
    for (const [message, paths] of summary.failures) {
      rows.push(h('p', { class: 'muted' }, [message]), nameList(paths));
    }
  }
  if (summary.originalBytes > 0) {
    rows.push(
      h('p', { class: 'readout' }, [
        `${formatBytes(summary.originalBytes)} → ${formatBytes(summary.outputBytes)} ` +
          `(${formatSizeChange(summary.originalBytes, summary.outputBytes)})`,
      ]),
    );
  }
  if (summary.notTrimmedNames.length > 0) {
    const count = summary.notTrimmedNames.length;
    rows.push(
      h('p', { style: 'color:var(--warning)' }, [
        `${plural(count, 'file')} not trimmed, because no audio was found above the threshold:`,
      ]),
      nameList(summary.notTrimmedNames),
    );
  }
  for (const [conversion, count] of Object.entries(summary.formatConversions)) {
    rows.push(h('p', {}, [`${plural(count, 'file')} converted ${conversion}`]));
  }
  if (summary.keptFloatCount > 0) {
    rows.push(
      h('p', {}, [
        `${plural(summary.keptFloatCount, 'file')} kept as 32-bit float because the peaks would have clipped at a lower bit depth`,
      ]),
    );
  }
  rows.push(h('p', { class: 'muted' }, [outputDescription]));

  const overLength = summary.overKoIILengthNames;
  if (overLength.length > 0) {
    rows.push(
      h('div', { style: 'color:var(--warning)' }, [
        h('p', {}, [
          `${plural(overLength.length, 'file')} still over ${KO_II_MAX_DURATION_SEC}s, saved with a leading underscore for KO II sorting:`,
        ]),
        nameList(overLength),
      ]),
    );
  }

  if (summary.aborted) {
    rows.unshift(h('p', { style: 'color:var(--warning)' }, ['Processing was stopped before all files finished.']));
  }

  return h('div', {}, rows);
}

/** Scrolls on its own once long, so a big batch's list doesn't bury the rest of the dialog. */
function nameList(names: string[]): HTMLElement {
  return h(
    'ul',
    { class: 'name-list', tabindex: '0' },
    names.map((name) => h('li', {}, [name])),
  );
}
