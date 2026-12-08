import { HABITS, PAIRS, duel, theatreOf } from "./arena.mjs";
const theatre = theatreOf(PAIRS[0]);
for (let turn = 0; turn < 3; turn += 1) duel({ theatre, commands: [HABITS.plain, HABITS.advance], days: 90, seed: `p${turn}` });
