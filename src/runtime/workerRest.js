/*! Open Historia — a background worker given up while it has nothing to do © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A worker that holds the engine's map holds some hundreds of megabytes, and what WebAssembly has once taken it never
// gives back: only ending the worker does. One kept for the sitting held the most it ever needed for as long as the
// game was open. A worker is ended once it has had nothing to do for a while, and made again when next asked.
//
//   createWorkerRest({ letGo })
//     letGo()    ends the worker (whoever made it makes another when next needed)
//   rest.begin()    a piece of work is asked of it
//   rest.end(ms)    ...and is over, however it ended: with none left it is let go `ms` from now
//   rest.busy()     whether any is under way
//
// Where Android says memory is short (memoryPressure.js) a worker with nothing to do is let go at once.

import { onMemoryPressure } from "./memoryPressure.js";

export const createWorkerRest = ({ letGo }) => {
  let busy = 0;
  let timer = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const rest = {
    begin: () => {
      stop();
      busy += 1;
    },
    end: (ms) => {
      busy = Math.max(0, busy - 1);
      if (busy > 0) return;
      stop();
      timer = setTimeout(() => {
        timer = null;
        letGo();
      }, Math.max(0, Number(ms) || 0));
      // (In node a timer would hold a test open.)
      timer?.unref?.();
    },
    busy: () => busy > 0,
  };
  onMemoryPressure(() => {
    if (busy > 0) return;
    stop();
    letGo();
  });
  return rest;
};
