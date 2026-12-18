import './styles/main.css';
import { Game } from './core/Game';

const container = document.getElementById('app')!;
const game = new Game(container);

// Exposed for automated tests and debugging from the console.
(window as unknown as { __srx: Game }).__srx = game;

game.init().catch((err) => {
  console.error('[STUNT RIDER X] failed to start', err);
});

if (import.meta.hot) import.meta.hot.dispose(() => game.dispose());
