import { h } from '../dom';

export interface ModalOptions {
  titleId: string;
  title: string;
  body: Array<Node | null>;
  /** The single primary button; it takes focus when the modal opens. */
  closeLabel: string;
  /** Runs once, however the modal was closed. */
  onClose?: () => void;
}

/**
 * Opens a native modal <dialog>: the browser keeps Tab inside it, makes the page
 * behind it inert, and returns focus to the opener. Closes on the button, Escape,
 * or a backdrop click.
 */
export function openModal({ titleId, title, body, closeLabel, onClose }: ModalOptions): void {
  const closeButton = h('button', { class: 'primary', autofocus: true, onclick: () => dialog.close() }, [closeLabel]);
  const dialog = h(
    'dialog',
    {
      class: 'modal-overlay',
      'aria-labelledby': titleId,
      onclick: (e: Event) => {
        if (e.target === dialog) dialog.close();
      },
      onclose: () => {
        dialog.remove();
        onClose?.();
      },
    },
    [
      h('div', { class: 'modal' }, [
        h('h2', { id: titleId }, [title]),
        ...body,
        h('div', { class: 'button-row end' }, [closeButton]),
      ]),
    ],
  );
  document.body.append(dialog);
  dialog.showModal();
}
