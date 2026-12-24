import { h } from '../dom';
import { loadWelcomeOptIn, saveShowWelcome } from '../../settings/settingsManager';

/** Opens the About modal; closes on the Close button, Escape, or a backdrop click. */
export function openAboutDialog(): void {
  const close = () => {
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };

  const closeButton = h('button', { class: 'primary', onclick: close }, ['Close']);
  const showWelcomeCheckbox = h('input', {
    type: 'checkbox',
    id: 'about-show-welcome',
    checked: loadWelcomeOptIn(),
    onchange: () => saveShowWelcome(showWelcomeCheckbox.checked),
  });

  const overlay = h(
    'div',
    {
      class: 'modal-overlay',
      onclick: (e: Event) => {
        if (e.target === overlay) close();
      },
    },
    [
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'about-title' }, [
        h('h2', { id: 'about-title' }, ['About Sample Trimmer']),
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
        h('div', { style: 'display:flex; justify-content:flex-end; margin-top:16px' }, [closeButton]),
      ]),
    ],
  );

  document.addEventListener('keydown', onKeyDown);
  document.body.append(overlay);
  closeButton.focus();
}

export function renderAboutButton(): HTMLElement {
  return h('button', { class: 'about-button', onclick: openAboutDialog }, ['About']);
}
