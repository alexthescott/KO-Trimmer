import { h } from '../dom';
import { loadWelcomeOptIn, saveShowWelcome } from '../../settings/settingsManager';

export class WelcomeView {
  element: HTMLElement;

  constructor(onDone: () => void) {
    // Shown once: marked seen as soon as it appears, unless the user opts in to seeing it every time.
    const showOnStartupCheckbox = h('input', {
      type: 'checkbox',
      id: 'welcome-show-on-startup',
      checked: loadWelcomeOptIn(),
      onchange: () => saveShowWelcome(showOnStartupCheckbox.checked),
    });
    saveShowWelcome(showOnStartupCheckbox.checked);

    this.element = h('div', { class: 'modal-overlay' }, [
      h('div', { class: 'modal' }, [
        h('h2', {}, ['Welcome to Sample Trimmer']),
        h('p', {}, [
          'Cut the silence from a folder of samples so more of them fit on your OP-1, OP-Z, Pocket Operator, or MPC. Your files stay on your device.',
        ]),
        h('ol', {}, [
          h('li', {}, ['Drop in audio files or a folder.']),
          h('li', {}, ['Pick a preset, or set the silence threshold, padding, and output format yourself.']),
          h('li', {}, ['Select a file to hear it before and after, and drag the handles if a trim is off.']),
          h('li', {}, ['Click Process files.']),
        ]),
        h('div', { class: 'checkbox-row' }, [
          showOnStartupCheckbox,
          h('label', { for: 'welcome-show-on-startup' }, ['Show this every time the app opens']),
        ]),
        h('div', { style: 'display:flex; justify-content:flex-end; gap:8px; margin-top:16px' }, [
          h('button', { class: 'primary', onclick: onDone }, ['Get started']),
        ]),
      ]),
    ]);
  }
}
