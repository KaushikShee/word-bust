import '@fontsource/unbounded/latin-700.css';
import '@fontsource/unbounded/latin-900.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import './style.css';
import { Game } from './game';

async function boot(): Promise<void> {
  const app = document.getElementById('app')!;
  try {
    // Key legends are drawn to canvas, so their font must be ready first.
    await Promise.all([document.fonts.load('600 64px "IBM Plex Mono"'), document.fonts.load('900 40px "Unbounded"')]);
  } catch {
    /* fall back to system fonts */
  }
  const game = new Game(app);
  game.start();
  if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;
}

void boot();
