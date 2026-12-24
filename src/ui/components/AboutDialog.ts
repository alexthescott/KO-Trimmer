import { h } from '../dom';
import { openModal } from './modal';
import { loadWelcomeOptIn, saveShowWelcome } from '../../settings/settingsManager';

export function openAboutDialog(): void {
  const showWelcomeCheckbox = h('input', {
    type: 'checkbox',
    id: 'about-show-welcome',
    checked: loadWelcomeOptIn(),
    onchange: () => saveShowWelcome(showWelcomeCheckbox.checked),
  });

  openModal({
    titleId: 'about-title',
    title: 'About Sample Trimmer',
    closeLabel: 'Close',
    body: [
      h('p', {}, [
        'Sample Trimmer cuts the silence from the start and end of your samples, so more of them fit on an ' +
          'OP-1, OP-Z, EP series, Pocket Operator, or MPC.',
      ]),
      h('p', {}, [
        'To shrink files further, convert them to mono, lower the sample rate or bitrate, or speed them up like ' +
          'tape. You can check and adjust each trim in the waveform editor before processing.',
      ]),
      h('p', {}, [
        h('strong', {}, ['Your samples are never uploaded.']),
        ' All processing happens in your browser, and the app works offline once installed.',
      ]),
      h('p', { class: 'muted' }, [
        'MP3 files stay MP3, AIFF stays AIFF, and everything else is saved as WAV. WAV and AIFF are 16-bit unless ' +
          'you turn on Preserve bit depth or the file would clip, in which case it is saved as 32-bit float. ' +
          'Files still longer than 20 seconds after processing get a "_" prefix for KO II sorting.',
      ]),
      h('div', { class: 'checkbox-row' }, [
        showWelcomeCheckbox,
        h('label', { for: 'about-show-welcome' }, ['Show the welcome screen every time the app opens']),
      ]),
    ],
  });
}

export function renderAboutButton(): HTMLElement {
  return h('button', { class: 'about-button', onclick: openAboutDialog }, ['About']);
}
