/*! Open Historia — forces: what the story says of the ground is made to happen © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "if the ai wants something to happen, the engine should make that happen.
// like if the ai wants certain polish territory and regions to be controlled by
// germany and others by the ussr by a scertain date so things are realistic,
// the war simulation should turn more into like an animation to cause that to
// happen. make the tools for the timeskip ai that writes the story very easy
// to use and put that weight of making it happen on the engine" (the owner,
// 2026-11-15).
//
// The story is the author. All it has to say of the ground is: this region is
// that country's on this date (one line of its answer; a whole country in one
// line too). It moves no troops for it and proves nothing. That is the script
// (`input.script`), and a run is told all of it on its first day, so the days
// before a date lead up to it:
//
//   a drive      where the region is an enemy's, the country's nearest
//                formations are sent to take it (as many as its size asks), from
//                the first day they are at war. They are hurried enough to be
//                through it by the date, they fight with the story behind them
//                (DRIVE_TILT), and the enemy in their way gives way before them
//                once most of the time is gone
//   kept         where the region is its own already, it is kept: nothing
//                hands it over before the date, whoever stands in it
//   the date     on the date the region is the country's in the records,
//                whatever was still left to do: what remained of it falls, the
//                enemy's formations in it fall back to their own ground (or lay
//                down their arms where they have none to go to), and ground an
//                enemy had taken of a region that was kept is given up
//   until then   a region the script names does not change hands by the
//                engine's own rules: the story has said when it does
//   from then on a region the story has spoken for stays as the story left it
//                for the rest of the period: nobody at war with the country it
//                was given to takes ground of it or marches into it, those of
//                his formations still in it go on falling back until they are
//                out, and it does not change hands, until the story speaks of
//                it again (a later line of the script) or the period is over. A story that says a region is
//                one country's on the sixteenth is not to find it another's on
//                the twentieth, of the engine's own doing
//
// A region held in parts (ground.js) may be spoken of a part at a time: the
// part one holder has is another's on the date (`heldBy`, the holder whose
// part it is), and the rest of the region stays as it was. Until then, where
// the two are at war, the taker's nearest formations are sent to take it as
// for a region; nothing is kept or settled for the region, which others still
// hold parts of.
//
// What the story does not speak of is left to the engine: the armies fight it
// out as they are commanded, and the story is told how that went.
//
// A country somebody plays is never ordered about by the script: the player
// commands it. Where the story says the player's country takes a region, the
// player's formations that are conquering there have the story behind them and
// the region is theirs on the date; nobody marches for it who was not sent.
//
// Pure, the same on every machine, and runs in bare node.

import { refugeOf } from "./combat.js";
import { CONTACT_KM } from "./constants.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { bystanderTo } from "./taking.js";

// A drive sends one formation to so many square kilometres of what it is to take, no fewer and no more than these.
export const DRIVE_KM2 = 4000;
export const DRIVE_LEAST = 2;
export const DRIVE_MOST = 12;
// How many times as hard troops with the story behind them strike: tilt.js.
export { DRIVE_TILT } from "./tilt.js";
// The enemy in a drive's way gives way before it once this share of its days is gone.
export const GIVE_WAY_AFTER = 0.5;
// What giving way costs a formation, in strength.
const GIVE_WAY_LOSS = 10;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value : []);

// The script as a run reads it: [{ day, regionId, land, heldBy? }] and [{ day, from, land }] (every region `from`
// holds), the earliest first.
const readScript = (script) => list(script)
  .map((entry) => ({ day: Math.max(0, Math.round(Number(entry?.day) || 0)), regionId: clean(entry?.regionId), from: clean(entry?.from), land: clean(entry?.land), heldBy: entry?.regionId ? clean(entry?.heldBy) : "", done: false }))
  .filter((entry) => entry.land && (entry.regionId || entry.from))
  .sort((one, other) => one.day - other.day);

// The director of a run: (run) => void, asked each morning once the day's own changes are in.
//   script    what the story says is so, and from which day
//   players   the countries people play: the script orders none of their formations
//   settled   what the story had settled before this run began ([{ regionId, land }]): a copy of a run that
//             is under way is told it (planner.js copyOf)
export const createDirector = ({ script = [], players = [], settled = [] } = {}) => {
  const entries = readScript(script);
  const played = new Set(list(players).map(nameKey));
  const drives = new Map();
  // What the story has settled so far: region => whose it is.
  const stands = new Map();
  let begun = false;

  const direct = (run) => {
    const { atlas, holders, relations, ground, era } = run;
    run.driven = new Map();
    for (const troop of run.troops) troop.drive = null;
    if (!begun) {
      begun = true;
      for (const entry of list(settled)) {
        const region = atlas.indexOf.get(clean(entry?.regionId));
        if (region !== undefined && clean(entry?.land)) stands.set(region, clean(entry.land));
      }
    }
    // What the story has settled stands, until it speaks of that region again or the period is over.
    for (const [region, land] of stands) run.driven.set(region, { to: land, settled: true });
    const { measure } = atlas;
    const regionsOf = (entry) => {
      if (entry.regionId) {
        const region = atlas.indexOf.get(entry.regionId);
        return region === undefined ? [] : [region];
      }
      const key = nameKey(entry.from);
      const found = [];
      for (let region = 0; region < atlas.regions.length; region += 1) if (nameKey(holders.land(region)) === key) found.push(region);
      return found;
    };
    const foes = (region, owner) => run.troops.filter((troop) => !troop.gone && troop.region === region && relations.hostile(owner, troop.owner));
    // A formation gives way: it falls back to ground its own side holds, or lays down its arms where it has none.
    // (`leaving`: one only on its way out of a region settled before today, which costs it nothing more.)
    const giveWay = (troop, last, leaving = false) => {
      if (troop.gone) return;
      const refuge = refugeOf(run, troop);
      if (!refuge) {
        if (last) run.finish(troop, "surrendered");
        return;
      }
      // (One falling back already goes on to the ground that is still its side's.)
      if (troop.out) {
        troop.refuge = refuge;
        troop.route = null;
        return;
      }
      if (!leaving) run.lose(troop, GIVE_WAY_LOSS);
      if (troop.gone) return;
      troop.refuge = refuge;
      troop.out = true;
      run.store.place(troop);
      troop.quiet = 0;
      troop.works = 0;
      troop.route = null;
      if (!leaving) run.say({ k: "gave-way", id: troop.id, owner: troop.owner, at: troop.region });
    };
    // Nobody at war with the one a region was settled on stays in it: he goes on falling back until he is out.
    for (const [region, land] of stands) for (const troop of foes(region, land)) giveWay(troop, true, true);
    if (entries.every((entry) => entry.done)) return;

    // The date has come: it is so. Every region whose day it is first, and then those it leaves on the wrong
    // side of it: nobody falls back onto ground that changes hands the same day.
    const today = new Map();
    const fallen = [];
    for (const entry of entries) {
      if (entry.done) continue;
      const regions = regionsOf(entry);
      if (entry.heldBy) {
        // One holder's part of a region: on the date it is the taker's, and the rest of the region as it was. Where
        // it is the part of the region's holder in the records, the records follow and the others keep their parts.
        if (run.day >= entry.day) {
          for (const region of regions) {
            if (nameKey(entry.heldBy) === nameKey(entry.land)) continue;
            if (!holders.group(region) && nameKey(holders.land(region)) === nameKey(entry.heldBy)) run.setHolder(atlas.regions[region].id, { land: entry.land, keep: true });
            ground.handOver(region, entry.heldBy, entry.land);
            run.networksStale = true;
          }
          entry.done = true;
          continue;
        }
        const key = `${nameKey(entry.land)}|${entry.day}|${nameKey(entry.heldBy)}`;
        const group = today.get(key) ?? { key, to: entry.land, day: entry.day, heldBy: entry.heldBy, regions: [] };
        group.regions.push(...regions);
        today.set(key, group);
        continue;
      }
      if (run.day >= entry.day) {
        for (const region of regions) {
          fallen.push([region, entry.land]);
          if (nameKey(holders.land(region)) !== nameKey(entry.land) || (holders.group(region) && relations.hostile(entry.land, holders.group(region)))) {
            run.setHolder(atlas.regions[region].id, { land: entry.land, ...(holders.group(region) && relations.hostile(entry.land, holders.group(region)) ? { group: "" } : {}) });
          } else if (ground.has(region)) {
            // (Kept: what an enemy had taken of it is given up. A part of a country at war with none of them is its own
            // still: taking.js bystanderTo.)
            const enemies = ground.presentIn(region).map((entry) => entry.owner).filter((owner) => relations.hostile(owner, entry.land));
            ground.drop(region, bystanderTo(relations, [entry.land, ...enemies]));
            run.networksStale = true;
          }
          stands.set(region, entry.land);
          run.driven.set(region, { to: entry.land, settled: true });
        }
        entry.done = true;
        continue;
      }
      // Until then it changes hands by nobody's doing but the story's.
      for (const region of regions) run.driven.set(region, { to: entry.land, day: entry.day });
      const key = `${nameKey(entry.land)}|${entry.day}`;
      const group = today.get(key) ?? { key, to: entry.land, day: entry.day, regions: [] };
      group.regions.push(...regions);
      today.set(key, group);
    }
    for (const [region, land] of fallen) for (const troop of foes(region, land)) giveWay(troop, true);

    for (const group of today.values()) {
      const { to, day } = group;
      // What is still to be taken: the regions named that an enemy of the country holds. (One held by somebody
      // it is not at war with waits for its date: that is a handing over, not a campaign.)
      const wanted = group.regions.filter((region) => {
        const holder = group.heldBy || holders.holder(region);
        return Boolean(holder) && !relations.together(to, holder) && (relations.hostile(to, holder) || (!group.heldBy && relations.hostile(to, holders.land(region))));
      });
      // The regions of its own that are named: kept. Its side's formations standing in them have the story behind them.
      // (Not a part: the rest of the region is others'.)
      const kept = new Set(group.heldBy ? [] : group.regions.filter((region) => relations.together(to, holders.holder(region))));
      for (const troop of run.troops) {
        if (!troop.gone && kept.has(troop.region) && relations.together(troop.owner, to)) troop.drive = { day, pace: 0 };
      }
      if (wanted.length === 0) {
        drives.delete(group.key);
        continue;
      }
      const drive = drives.get(group.key) ?? { since: run.day, ids: [], given: "" };
      drives.set(group.key, drive);
      const left = Math.max(1, day - run.day);
      const wantedSet = new Set(wanted);
      let troops;
      if (played.has(nameKey(to))) {
        // The player's own: those of his formations that are conquering in, or sent to take, what the story says he takes.
        const ordered = new Set(run.orders.filter((order) => (order.state === "standing" || order.state === "under-way") && order.kind === "take" && order.regions.some((id) => wantedSet.has(atlas.indexOf.get(id)))).map((order) => order.id));
        troops = run.troops.filter((troop) => !troop.gone && !troop.out && troop.key === nameKey(to) && troop.mode === "conquer" && (wantedSet.has(troop.region) || ordered.has(troop.orderId)));
      } else {
        // Its nearest formations, as many as the ground asks: kept to the drive from day to day, made up where some are gone.
        let area = 0;
        for (const region of wanted) area += atlas.regions[region].areaKm2;
        const count = Math.max(DRIVE_LEAST, Math.min(DRIVE_MOST, Math.ceil(area / DRIVE_KM2)));
        const byId = new Map(run.troops.map((troop) => [troop.id, troop]));
        troops = drive.ids.map((id) => byId.get(id)).filter((troop) => troop && !troop.gone && !troop.out);
        if (troops.length < count) {
          const taken = new Set(troops);
          const middle = atlas.regions[wanted[0]].at;
          const spare = run.troops.filter((troop) => !troop.gone && !troop.out && troop.region >= 0 && troop.key === nameKey(to) && troop.kind !== "garrison" && !troop.drive && !taken.has(troop))
            .map((troop) => ({ troop, km: kmBetween(troop.lng, troop.lat, middle[0], middle[1], measure) }))
            .sort((one, other) => one.km - other.km || one.troop.at - other.troop.at);
          for (const { troop } of spare.slice(0, count - troops.length)) troops.push(troop);
        }
        drive.ids = troops.map((troop) => troop.id);
        const given = `${wanted.join(",")}|${drive.ids.join(",")}`;
        if (troops.length > 0 && given !== drive.given) {
          drive.given = given;
          run.give({ owner: to, by: "story", kind: "take", units: drive.ids, regions: wanted.map((region) => atlas.regions[region].id) });
        }
      }
      // Hurried enough to be through it in time: from where each stands to the far side of what is to be taken.
      for (const troop of troops) {
        let far = 0;
        for (const region of wanted) {
          const record = atlas.regions[region];
          far = Math.max(far, kmBetween(troop.lng, troop.lat, record.at[0], record.at[1], measure) + record.spanKm / 2);
        }
        troop.drive = { day, pace: far / Math.max(1, left - 1) };
      }
      // Most of the time gone, the enemy standing in their way gives way before them.
      if (troops.length > 0 && run.day - drive.since >= GIVE_WAY_AFTER * (day - drive.since)) {
        const near = 2 * CONTACT_KM[era];
        for (const region of wanted) {
          for (const foe of foes(region, to)) {
            if (troops.some((troop) => kmBetween(troop.lng, troop.lat, foe.lng, foe.lat, measure) <= near)) giveWay(foe, false);
          }
        }
      }
    }
  };
  // What a checkpoint keeps (run.js), and the same put back: how far the script has come, the drives under way, and
  // what the story has settled so far. (The script itself is the run's input: one resumed is given the same.)
  direct.kept = () => ({ done: entries.map((entry) => entry.done), drives, stands, begun });
  direct.resume = (was) => {
    entries.forEach((entry, at) => {
      entry.done = was.done[at] === true;
    });
    drives.clear();
    for (const [key, drive] of was.drives) drives.set(key, drive);
    stands.clear();
    for (const [region, land] of was.stands) stands.set(region, land);
    begun = was.begun;
  };
  return direct;
};
