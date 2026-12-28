import { deadline, startTurn, step, type TurnEffect, type TurnEvent } from '../turn';

/** Works events through the rules one at a time, and ticks whenever a wait is over. */
export function createTurns(run: (effect: TurnEffect) => void, onStepped: () => void) {
  let turn = startTurn(Date.now());
  let timer: NodeJS.Timeout | undefined;
  let isStepping = false;
  let isOver = false;
  const events: TurnEvent[] = [];

  function wait(): void {
    clearTimeout(timer);
    const at = deadline(turn);
    if (isOver || at === null) return;
    timer = setTimeout(() => dispatch({ kind: 'tick' }), Math.max(0, at - Date.now()));
  }

  function dispatch(event: TurnEvent): void {
    if (isOver) return;
    events.push(event);
    // An effect may cause the next event; it has its turn after this one.
    if (isStepping) return;
    isStepping = true;
    for (let next = events.shift(); next && !isOver; next = events.shift()) {
      const stepped = step(turn, next, Date.now());
      turn = stepped.turn;
      for (const effect of stepped.effects) run(effect);
    }
    isStepping = false;
    wait();
    onStepped();
  }

  wait();
  return {
    now: () => turn,
    dispatch,
    end(): void {
      isOver = true;
      clearTimeout(timer);
    },
  };
}
