import { openModal } from './modal';
import { renderResultsSummary } from './ResultsSummary';
import type { BatchSummary } from '../../app/processBatch';

/** Opens the batch results modal; `onDismiss` runs once, however it is closed. */
export function openResultsDialog(summary: BatchSummary, outputDescription: string, onDismiss: () => void): void {
  openModal({
    titleId: 'results-title',
    title: 'Results',
    body: [renderResultsSummary(summary, outputDescription)],
    closeLabel: 'Close',
    onClose: onDismiss,
  });
}
