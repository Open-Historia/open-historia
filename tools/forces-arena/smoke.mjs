// A quick look that the arena runs: which pairs are theatres, one war between two habits, and one with the teacher.
import { HABITS, PAIRS, createCommander, duel, theatreOf } from "./arena.mjs";
let t = Date.now();
const found = PAIRS.map((pair) => [pair, theatreOf(pair)]);
console.log(`theatres read in ${Date.now() - t} ms:`, found.map(([pair, theatre]) => `${pair.join("-")}${theatre ? `(${theatre.atlas.regions.length})` : "(none)"}`).join(" "));
const theatre = theatreOf(PAIRS[0]);
t = Date.now();
const plain = duel({ theatre, commands: [HABITS.plain, HABITS.advance], days: 90 });
console.log(`plain v advance: margin ${plain.margin.toFixed(1)} in ${Date.now() - t} ms`, JSON.stringify(plain.first));
t = Date.now();
let looks = 0;
const taught = duel({ theatre, commands: [createCommander({ teacher: {}, follow: "teacher", tell: () => { looks += 1; } }), HABITS.advance], days: 90 });
console.log(`teacher v advance: margin ${taught.margin.toFixed(1)} in ${Date.now() - t} ms, ${looks} looks`);
