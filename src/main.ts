import './ui/styles/app.css';
import { h } from './ui/dom';
import { appState } from './app/state';
import { loadShowWelcome } from './settings/settingsManager';
import { openWelcomeDialog } from './ui/views/WelcomeView';
import { MainView } from './ui/views/MainView';
import { ProcessingView } from './ui/views/ProcessingView';
import { registerServiceWorker } from './pwa/registerSW';
import { renderAboutButton } from './ui/components/AboutDialog';

const root = document.getElementById('app')!;

function renderHeader(): HTMLElement {
  return h('header', { class: 'app-header' }, [h('h1', {}, ['Sample Trimmer']), renderAboutButton()]);
}

let currentView: MainView | ProcessingView | null = null;

function showMain(): void {
  currentView?.destroy();
  const mainView = new MainView(() => showProcessing());
  currentView = mainView;
  renderBody(mainView.element);
}

function showProcessing(): void {
  currentView?.destroy();
  const processingView = new ProcessingView(appState.files, () => {
    showMain();
    // The controls that had focus are gone; continue from the top of the main view.
    root.querySelector<HTMLElement>('.drop-zone button')?.focus();
  });
  currentView = processingView;
  renderBody(processingView.element);
  processingView.focus();
}

function renderBody(viewEl: HTMLElement): void {
  root.replaceChildren(renderHeader(), viewEl);
}

async function bootstrap(): Promise<void> {
  showMain();

  if (loadShowWelcome()) openWelcomeDialog();

  registerServiceWorker();
}

void bootstrap();
