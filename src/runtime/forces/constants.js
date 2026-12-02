/*! Open Historia — forces: every number of the engine, in one place © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Every figure the forces engine goes by, each said in kilometres, days and
// strength, never in cells: there are none. A list of four is by era (before
// 1500, 1500 to 1849, 1850 to 1944, from 1945: runtime/unitMotion.js eraOf).

// ---- formations ------------------------------------------------------------------------
// The kinds of formation that walk the map. (Fleets are the engine's too, at sea: below and fleets.js. Air wings are
// the world's units, and strike from there.)
export const LAND_KINDS = Object.freeze(["infantry", "armor", "artillery", "garrison"]);
// What a formation at full strength is, and how many men that stands for.
export const FULL_STRENGTH = 100;
export const MEN_PER_FORMATION = Object.freeze([2000, 5000, 12000, 10000]);
// The most formations a world keeps, and the most one country fields (muster.js armySizeOf): four times what they
// were, with the armies (muster.js FORMATIONS_PER_POINT).
export const FORMATIONS_MOST = 24000;
export const FORMATIONS_PER_OWNER_MOST = 3600;
export const ARMIES_MOST = 600;
export const ORDERS_MOST = 1200;

// ---- moving ----------------------------------------------------------------------------
// Kilometres a day on the march, with no enemy near: on foot and by road.
export const MARCH_KM = Object.freeze({
  infantry: [25, 28, 30, 45],
  armor: [40, 45, 60, 90],
  artillery: [18, 22, 30, 45],
  garrison: [0, 0, 0, 0],
});
// Going forward on ground the enemy holds, or with the enemy within reach.
export const ADVANCE_KM = Object.freeze({
  infantry: [8, 8, 8, 12],
  armor: [12, 14, 14, 20],
  artillery: [5, 6, 7, 12],
  garrison: [0, 0, 0, 0],
});
// By rail, along a supply line its own country has laid, with no enemy near. None before the railway.
export const RAIL_KM = Object.freeze([0, 0, 300, 500]);
// By sea, harbour to harbour: galleys and coasters, sail, steam, sealift. Loading and landing are in the figure.
export const SEALIFT_KM = Object.freeze([110, 170, 400, 650]);
// A forced march: this much faster, and it tires and eats this much more.
export const FORCED_PACE = 1.3;
export const FORCED_COST = 1.5;
// The slowest and fastest the ground makes a march (a terrain level of 0 to 10; 10 is not crossed at all).
export const TERRAIN_SLOW_PER_LEVEL = 0.15;
export const TERRAIN_BARRED_LEVEL = 10;
// What a level of terrain adds to the defence of troops standing on it.
export const TERRAIN_DEFENCE_PER_LEVEL = 0.05;
// The ground of every region by its type (conditions.js groundOf): the Workshop's Pathfinding Speed of a region's type,
// held between GROUND_PACE_LEAST and GROUND_PACE_MOST, is what it makes of a march; slow ground is worth 1 + (1 -
// its pace, at most GROUND_SLOW_MOST) * GROUND_SLOW_DEFENCE to whoever defends it, and nothing is worth more than
// GROUND_DEFENCE_MOST with the scenario's hard ground over it. The old engine's figures (fronts/constants.js,
// fronts/combat.js terrainDefence).
export const GROUND_PACE_LEAST = 0.2;
export const GROUND_PACE_MOST = 2;
export const GROUND_SLOW_MOST = 0.8;
export const GROUND_SLOW_DEFENCE = 1.25;
export const GROUND_DEFENCE_MOST = 2;
// A formation that did not advance the day before (it made no attack, and went no farther than STILL_KM) fights a
// little harder the next, attacking and defending: "make it so troops that are not advancing also get a small
// strength boost" (the owner, 2026-10-14; fronts/dawn.js).
export const STILL_EDGE = 0.08;
export const STILL_KM = 2;
// How close two hostile formations come before they are in contact: neither
// passes the other, and they fight if either means to.
export const CONTACT_KM = Object.freeze([8, 10, 15, 25]);
// Formations sent to one place stand this far apart round it.
export const SPREAD_KM = Object.freeze([4, 5, 8, 12]);
// A formation is at its goal when it is this near it.
export const ARRIVED_KM = 2;
// A formation marching has the enemy about it where one of his formations is within this of it (march.js wary): a day's
// march of his and of its own, and the reach of contact. Then it feels its way forward at an advance's pace and looks out
// for contact; farther off it goes at the road's (or the railway's) pace, even in a region the enemy is about.
export const WARY_KM = Object.freeze(MARCH_KM.infantry.map((km, era) => 2 * km + CONTACT_KM[era]));
// Going forward over ground the enemy holds with none of his formations about: this share of a march.
export const UNOPPOSED_PACE = 0.6;

// ---- lines -----------------------------------------------------------------------------
// Two formations of one side this near each other, with none of their side
// between them, are a line: the ground between them is theirs to hold or to
// take, and nobody of the enemy's passes between them without a fight.
export const LINK_KM = Object.freeze([30, 40, 60, 90]);
// A formation holds this much line at its full worth; one stretched over more
// is the thinner for it where the line is struck, down to THIN_LEAST.
export const LINE_FULL_KM = Object.freeze([12, 16, 24, 36]);
export const THIN_LEAST = 0.5;
// A formation told to attack, under no order, goes after the enemy this far from where it stands.
export const SEEK_KM = Object.freeze([60, 80, 120, 180]);

// ---- fighting --------------------------------------------------------------------------
// What a day's fight costs, in strength, at even odds: what a formation brings to it against what the one it
// presses stands against it with. A fight goes by the SQUARE ROOT of the odds, held between ODDS_LEAST and
// ODDS_MOST: the one pressed loses by the odds against it, and those that press one standing its ground pay
// ATTACK_COST times what the odds the other way come to, shared among them by what each brought (combat.js), as
// the old engine had it (fronts/combat.js). Going by the odds themselves, the engine took three to five times the
// old engine's losses a day, and every attacker of a side that outnumbered the other wore the defender down by the
// whole of its advantage. At even odds the one pressed loses this much a day and the one pressing half again as
// much: about the old engine's 0.6 and 0.9. "Go lower and accept slower breakthroughs" (the owner, 2026-12-01): at 2
// a fight wore a formation down to breaking inside a few weeks, and the whole map lost 3 a fighting formation-day;
// here it loses some 1.4 (a 30-day run of five wars), a formation breaks in weeks to months (BREAK_AT), and what moves
// the fronts is ground given by the odds (GIVE_*), flanks, pockets and rings closed. At three to one the one pressed
// loses 1.7 times this, and the three pay 0.87 times this between them.
export const FIGHT_LOSS = 0.85;
export const ATTACK_COST = 1.5;
export const ODDS_LEAST = 0.3;
export const ODDS_MOST = 3;
// What standing its ground is worth to the one attacked.
export const DEFENDER_EDGE = 1.25;
// Flank and rear. A formation in a fight faces the enemy it is fighting (or straight out from the line it stands in)
// and keeps that front while the fight goes on (combat.js faceUp). Struck by one come round beside it (further off
// its front than the angle whose cosine is FLANK_SIDE_COS, about 100 degrees) it stands at FLANKED_DEFENCE of what it
// would; by one behind it (past FLANK_REAR_COS, about 135 degrees), at SURROUNDED_DEFENCE; and its works, dug facing
// the enemy, count only against a blow at its front. The old engine's figures (fronts/constants.js).
export const FLANKED_DEFENCE = 0.75;
export const SURROUNDED_DEFENCE = 0.55;
export const FLANK_SIDE_COS = -0.2;
export const FLANK_REAR_COS = -0.7;
// No more than this many formations can bear on one in a day: the rest wait
// their turn behind. More attackers do not shorten a fight past this.
export const FRONTAGE = 3;
// A day's fighting goes this much better or worse by fortune (drawn from the run's seed).
export const LUCK = 0.15;
// Ground given by the odds (combat.js giveGround). A formation pressed at odds better than GIVE_FROM_ODDS against it
// gives ground in contact, before it breaks: a share of its attackers' day's advance of GIVE_GAIN * (odds -
// GIVE_FROM_ODDS) / (odds + GIVE_SOFTNESS), about a third of it at two to one and a half at three to one, and they
// come on after it. At even odds and worse nothing moves. Above the old engine's figures (fronts/constants.js: from
// 1.15, a gain of 0.9): with a day's fight costing what it did there, the ground given is what moves a front, more
// than the breaking of the formations holding it.
export const GIVE_FROM_ODDS = 1;
export const GIVE_SOFTNESS = 2;
export const GIVE_GAIN = 1.35;
// Below this strength a formation breaks off and falls back; an attacker gives up its attack below ATTACK_STOP. (At
// half its strength, and not at 30: with a day's fight costing what it does, FIGHT_LOSS, a three-to-one attack on one
// holding its ground broke it in some three months at 30, after its attackers were spent; at half, in about two.)
export const BREAK_AT = 50;
export const ATTACK_STOP = 65;
// At or below this it is finished: destroyed, or surrendered where it was cut off.
export const GONE_AT = 8;
// A formation falling back with the enemy still on it takes this share of a day's losses, and gives none.
export const PURSUIT_SHARE = 0.5;
// It stands again when it is this strong, or has had this many days out of contact.
export const RALLY_AT = 70;
export const RALLY_DAYS = 6;
// Tiredness, 0 fresh to 1 spent (conditions.js tireDay), as the old engine had it (fronts/fatigue.js). A day adds
// TIRED_ADVANCE for a full day's advance of its kind with the enemy about (ADVANCE_KM; a shorter one its share: the old
// engine's march, which was all at the front), TIRED_MARCH for a full day's march on the road with nobody about
// (MARCH_KM: what the engine had for any march), TIRED_ATTACK for a day it pressed an attack, TIRED_DEFEND for a day it
// was only attacked; a day of none of them, going no farther than STILL_KM, takes TIRED_REST off: TIRED_REST_DUG
// times that behind works, and only its supply's share of it short of supply, TIRED_REST_CUT of it with none reaching
// it. A spent formation has lost TIRED_PUNCH of its attack, TIRED_GUARD of its defence and TIRED_LEGS of its pace. So
// a side that attacks every day wears itself out in a fortnight or so, and one that holds while another attacks
// comes back to it fresh.
export const TIRED_ADVANCE = 0.05;
// What the weather takes of a formation out in it (conditions.js weatherLossOf), the old engine's (fronts/weather.js):
// ATTRITION_WEATHER strength a day for each point of cold or heat (a blizzard is 1, frost 0.6, the desert's heat 0.5,
// a hard zone's winter more), up to (1 + ATTRITION_TIRED) times that spent, ATTRITION_DUG of it behind works, up to (1
// + ATTRITION_SHORT) times short of supply.
// Frozen water (conditions.js iceOf): crossed between shores no farther apart than ICE_CROSS_MOST_KM (the shores of a
// water its coast places within ICE_SHORE_KM of its box), at ICE_SPEED of a march; a formation on it when it thaws
// loses THAW_LOSS of its strength getting back to the shore it set out from (the old engine's, fronts/constants.js).
export const ICE_SPEED = 0.35;
export const THAW_LOSS = 0.3;
export const ICE_CROSS_MOST_KM = 120;
export const ICE_SHORE_KM = 15;
export const ATTRITION_WEATHER = 0.25;
export const ATTRITION_TIRED = 1;
export const ATTRITION_DUG = 0.6;
export const ATTRITION_SHORT = 1;
export const TIRED_MARCH = 0.01;
export const TIRED_ATTACK = 0.035;
export const TIRED_DEFEND = 0.015;
export const TIRED_REST = 0.07;
export const TIRED_REST_DUG = 1.25;
export const TIRED_REST_CUT = 0.25;
export const TIRED_PUNCH = 0.35;
export const TIRED_GUARD = 0.15;
export const TIRED_LEGS = 0.4;
// Attacking across a strait.
export const STRAIT_ATTACK = 0.6;
// What each kind is worth attacking and defending, against infantry at 1.
export const KIND_ATTACK = Object.freeze({ infantry: 1, armor: 1.5, artillery: 1.3, garrison: 0.6 });
export const KIND_DEFENCE = Object.freeze({ infantry: 1, armor: 1.1, artillery: 0.7, garrison: 1.1 });
// A formation at rest in supply is made good this much strength a day, from its country's men; one in a fight, with
// supply reaching it at all, REPLACE_IN_FIGHT, from its country's reserves, by its difficulty's `mend` (run.js
// edgeOf): the old engine made good a point a day of every troop not cut off, fighting or not (fronts/combat.js), at
// a fight's cost of 0.6 a day. A little, here, an eighth of a day's fight at even odds (FIGHT_LOSS): more, and a fight
// at the odds a staff attacks at never wears the one it presses down to breaking before its attackers are spent.
export const REPLACE_PER_DAY = 0.8;
export const REPLACE_IN_FIGHT = 0.1;

// ---- taking ground ---------------------------------------------------------------------
// Ground follows the troops, and only as they go forward. A formation that is
// conquering paints the ground it walks over (taking.js): its parts abreast
// across its front, each along its own way, about this many kilometres to
// each side of the formation at full strength, the front a formation of its
// time can hold; crowded by its own side's abreast of it, half the way to the
// nearest of them (never under half of this), so that a line paints its whole
// front and no more. Where it stands still it holds what it stands on, the same
// ground every day; locked in a fight it takes nothing new: the front stays
// where it is until somebody gives way.
export const TAKE_KM = Object.freeze([5, 6, 10, 12]);
// Formations of one line stand no farther apart than this many times TAKE_KM (abreast, in lanes, in rows): near
// enough that what they paint meets, and no strip of the enemy's is left between them.
export const LINE_GAP = 1.6;
// A region is a unit of the world's records, not of the fighting. It is
// handed over in them when its taker holds this share of it and nobody of the
// enemy's stands in it: the rest of it falls...
export const FINISH_SHARE = 0.85;
// ...or when it is cut off from its holder's country, with none of its troops
// in it, for this many days...
export const MOP_UP_DAYS = 5;
// ...and ground an enemy took of a region is forgotten when he holds no more than this share of it.
export const CLEAR_SHARE = 0.02;
// How much of a region each holder has is measured at places spread through
// it: one to this many square kilometres, no fewer and no more than these.
export const SAMPLE_KM2 = 120;
export const SAMPLES_LEAST = 24;
export const SAMPLES_MOST = 300;
// The most rows of taken ground kept for one region. A war's run lays a region's strokes down each evening as what
// they came to, a row a holder (ground.js layDown), and past this lays them down at once, folding only the ground it
// was handed (ground.js crowded); a copy of the war trying a plan folds its region into a part a holder (ground.js
// fold).
export const CLAIMS_PER_REGION_MOST = 3000;
// What a war's run keeps of the ground, in the numbers a world writes of it (a day's taking's outline, odd places and
// ways, a part's corners, a fill's places, a band's ends: ground.js costOf): so many to begin with and so many more for
// each day it has run, and never more than the most. Past that, the oldest days of the run in the regions that keep
// the most are laid down together as what they came to, a row a holder (ground.js keepWithin): the map plays those
// days as one, and nothing taken is forgotten. A month of the owner's war in Mexico keeps some 110,000; a world war
// fought over hundreds of regions for ninety days kept a hundred times that and more. What the run lets go of (gone)
// is kept within GONE_ROOM_SHARE of it again.
export const GROUND_ROOM_LEAST = 200000;
export const GROUND_ROOM_PER_DAY = 20000;
export const GROUND_ROOM_MOST = 2000000;
export const GONE_ROOM_SHARE = 0.5;
// An outline as a world keeps it (a part of a region, a day's taking, a fill: state.js): so many corners in all, so
// many polygons, and so many rings to a polygon at most. Past them it is made simpler, and then its smallest pieces
// let go (outline.js outlineWithin), never the whole of it.
export const SHAPE_POINTS_MOST = 12000;
export const SHAPE_POLYGONS_MOST = 200;
export const SHAPE_RINGS_MOST = 64;
export const SHAPE_MOST = Object.freeze({ points: SHAPE_POINTS_MOST, polygons: SHAPE_POLYGONS_MOST, rings: SHAPE_RINGS_MOST });

// ---- supply ----------------------------------------------------------------------------
// The days of supply a formation carries, what a day costs it, and how fast it
// is refilled where supply reaches it in full.
export const STOCK_DAYS = Object.freeze([6, 8, 10, 12]);
export const USE_REST = 0.5;
export const USE_MARCH = 1;
export const USE_FIGHT = 2;
export const REFILL_PER_DAY = 2;
// How fast a supply line is laid forward through ground newly held, in
// kilometres a day: the cart road, the railway relaid, the pipeline.
export const RAILHEAD_KM = Object.freeze([4, 6, 10, 20]);
// Ground that was its country's own all along is relinked this much faster.
export const HOME_RELINK = 2;
// A region feeds troops once its line is laid this far (0 to 1).
export const LINE_WORKS_AT = 0.5;
// How far carts and lorries carry from the end of the line to the troops.
export const HAUL_KM = Object.freeze([50, 80, 200, 350]);
// Supply carried within CORRIDOR_KM of ground the enemy holds, by the line or by the carts, counts CORRIDOR_COST
// kilometres for each it goes (supply.js carriedKm): a narrow corridor starves the thrust at its end, cut or not.
// The old engine's figures (fronts/constants.js). Only where the enemy has troops about, one of his formations within
// CORRIDOR_TROOPS_KM (three times the reach of contact): his empty ground shoots at nobody.
export const CORRIDOR_KM = 20;
export const CORRIDOR_COST = 4;
export const CORRIDOR_TROOPS_KM = Object.freeze([24, 30, 45, 75]);
// A formation standing on ground its side does not hold (one sent to attack, or only to move) is still
// reached from ground its side does hold when that is no farther off than this. Past it, it lives on its stock.
export const FORWARD_KM = Object.freeze([20, 25, 40, 60]);
// A line delivers in full this far from its source, falling to SUPPLY_LEAST at SUPPLY_FAR times as far.
export const SUPPLY_FULL_KM = Object.freeze([150, 250, 500, 800]);
export const SUPPLY_FAR = 3;
export const SUPPLY_LEAST = 0.35;
// A line that comes in by sea feeds this many formations in full for each port it has; more share it out. Four
// times what it was, with the armies (muster.js FORMATIONS_PER_POINT): a country's army overseas is fed as well as
// it was against its size.
export const PORT_FEEDS = Object.freeze([24, 40, 80, 160]);
// Below this many days of stock a formation fights and moves the worse for it, down to these at none.
export const LOW_STOCK_DAYS = 3;
export const STARVED_ATTACK = 0.25;
export const STARVED_DEFENCE = 0.6;
export const STARVED_PACE = 0.4;
// With none it cannot attack or take ground, and loses this much strength a day.
export const STARVING_LOSS = 1.5;
// Cut off with none for this long, it surrenders.
export const SURRENDER_DAYS = 10;

// ---- works: digging in and fortified lines --------------------------------------------
// One scale for both. A formation that stands still builds works where it is,
// a level every DIG_DAYS, as deep as what it is doing lets it (state.js MODES):
// a base where it is stationed (BASE_WORKS_MOST), field works where it defends
// (FIELD_WORKS_MOST), a scrape where it halts on the attack
// (FIELD_WORKS_HOLDING), nothing at ease. A built line is level 3 to 10. Every
// level is worth the same to those behind it.
export const BASE_WORKS_MOST = 3;
export const FIELD_WORKS_MOST = 2;
export const FIELD_WORKS_HOLDING = 1;
export const DIG_DAYS = Object.freeze([2, 3, 4, 3]);
export const DEFENCE_PER_LEVEL = 0.3;
export const LINE_LEVEL_LEAST = 3;
export const LINE_LEVEL_MOST = 10;
// A line is kept and fought for in stretches this long.
export const STRETCH_KM = 10;
// A formation within this of a stretch mans it.
export const MAN_KM = 15;
// The days a manned stretch stands against as many attackers as can come at it
// (FRONTAGE), by its level: the figure a player is told. Level 10 is never broken. Each level holds a little under
// twice as long as the one below it, to a year for the strongest a country can build: "level 9 should take about a
// year to breach" (the owner, 2026-11-26).
export const LINE_DAYS = Object.freeze({ 3: 10, 4: 18, 5: 33, 6: 60, 7: 110, 8: 200, 9: 365, 10: Infinity });
// A stretch nobody mans is obstacles without defenders: it stands this share of that.
export const UNMANNED_SHARE = 0.4;
// What breaking a stretch through costs each formation that assaults it the whole way, in strength, by the line's
// level: paid a share each day of the assault (assaultLossPerDay). A line that holds longer is not dearer to break
// for that: the cost is what it was when a level 9 line held 50 days, spread over the year it holds now, so that
// those who keep at it can see it through.
export const ASSAULT_COST = Object.freeze({ 3: 3.6, 4: 8.4, 5: 15, 6: 28.8, 7: 52.5, 8: 86.4, 9: 135, 10: 0 });
// Of a level 10 line, never broken: what attacking it costs a day all the same.
export const ASSAULT_LOSS_UNBROKEN = 3;
// What attacking a stretch of a line costs each formation that does, in strength a day.
export const assaultLossPerDay = (level) => {
  const days = LINE_DAYS[level];
  if (!(days < Infinity)) return ASSAULT_LOSS_UNBROKEN;
  return (ASSAULT_COST[level] ?? 0) / days;
};
// A breach is sealed this many times faster than it was made, by a formation manning it with no enemy on it.
export const SEAL_SPEED = 2;
// Artillery assaulting a line is a siege train: it wears the line this many times as fast as other troops
// (works.js siegeWorth; fronts/walls.js).
export const SIEGE_TRAIN = 3;

// ---- the staff of a country nobody plays ---------------------------------------------
// How often it looks at its war again, and the odds it wants at the place it attacks: three to one,
// which is what breaks a defender that has had time to dig (two to one when it throws everything in).
export const STAFF_EVERY_DAYS = 5;
export const STAFF_ATTACK_ODDS = 3;
export const STAFF_ALL_OUT_ODDS = 2;
// One formation holds a stretch of border against this many of the enemy's near it.
export const STAFF_HOLDS_AGAINST = 3;
// The share of its army it keeps back from the front, at home.
export const STAFF_RESERVE = 0.1;
// A staff outmatched (its side's strength under ENGINEER_OUTMATCHED of its enemies') asks for a fortified line along
// its most threatened border, ENGINEER_BEHIND_KM back from it (scaled as the line's distances are); it is built at the
// highest level up to ENGINEER_LEVEL_MOST whose building takes no longer than ENGINEER_DAYS_MOST, and where none would,
// shortened about its middle down to ENGINEER_KM_LEAST (staff.js, engineer.js; the old engine's lab engineer's figures).
export const ENGINEER_OUTMATCHED = 0.8;
export const ENGINEER_BEHIND_KM = 25;
export const ENGINEER_LEVEL_MOST = 7;
export const ENGINEER_DAYS_MOST = 60;
export const ENGINEER_KM_LEAST = 30;
// The stance a staff takes by its own judgement (staff.js judgedPosture): by its side's strength against its enemies',
// those called up and still coming counted. Lower than the old engine's 1.25, 1.5 and 0.55, which probed between
// (fronts/staff.js): "lower the attack threshold, the game should be engaging" (the owner, 2026-12-01).
export const STAFF_ATTACKER_ADVANCES = 1;
export const STAFF_DEFENDER_ADVANCES = 1.2;
export const STAFF_DIGS_IN_UNDER = 0.45;
export const STAFF_RETAKE_ODDS = 0.7;
// A staff calls men up by need (staff.js mobilise), as the old engine's did (fronts/staff.js callUpNeed): the day its
// country is first at war, all it can field; after that at most once in STAFF_CALL_UP_DAYS, so many of all it can field
// as the need is:
//   its heart at stake    its capital lost, or the enemy within STAFF_CAPITAL_THREAT_KM of it (scaled as the line's
//                         distances are), or STAFF_HOMELAND_SHARE of its land lost: STAFF_CALL_UP_MOBILISE, and past all it
//                         can field in peace if need be, to STAFF_CALL_UP_CEILING times it
//   losing ground         the enemy holds ground of its own land: STAFF_CALL_UP_LOSING
//   thin                  fewer under arms than STAFF_THIN_SHARE of all it can field: STAFF_CALL_UP_THIN
// It called up all it could field at every look, so that every formation lost was made good within the week.
export const STAFF_CALL_UP_DAYS = 30;
export const STAFF_CALL_UP_MOBILISE = 0.5;
export const STAFF_CALL_UP_LOSING = 0.25;
export const STAFF_CALL_UP_THIN = 0.15;
export const STAFF_THIN_SHARE = 0.8;
export const STAFF_CALL_UP_CEILING = 1.5;
export const STAFF_CAPITAL_THREAT_KM = 150;
export const STAFF_HOMELAND_SHARE = 0.1;

// ---- how finely a run works the ground out (run.js `fidelity`) ------------------------------
// "the AI should not take forever" (the owner, of a time skip whose war took 45 s, 2026-11-28: "do 2 and 3"). A
// real day of the war works the ground out in full: every formation's parts, the lines between them swept, ground
// run together like droplets, narrow ground looked for and fallen. A commander's copies of the war, where a plan is
// tried for a few days and only how the war then stands is weighed (planner.js standingOf: shares of regions, towns,
// strength, who is cut off), work it out coarsely: each formation one band along its way as broad as its whole
// front, the ground between two abreast one band between them, and pockets read by the regions' own places alone.
// Their choices may differ a little from what the full reading would have made them; the war itself is always
// fought in full.
export const FULL_FIDELITY = "full";
export const TRIAL_FIDELITY = "trial";
// A formation's whole front, as a share of its brush: its outer parts' places across it and how far round them each
// paints (taking.js PART_SPACING, PART_REACH_LEAST, PART_REACH_MORE), the one band of a copy trying a plan.
export const TRIAL_FRONT_OF_BRUSH = 1.1;

// ---- formations with nothing to do (run.js idle) -------------------------------------------
// A formation under no order with no enemy formation within this many times SEEK_KM of it in the morning has nothing
// to do that day but stand: it is not marched, looks for nobody to go for, and fights nobody unless one of the enemy
// comes within contact of it by evening.
export const IDLE_WAKE_OF_SEEK = 1.25;

// ---- the war at sea (fleets.js, naval.js, admiralty.js) -------------------------------------
// "lets build a full naval war system into the war engine" (the owner, 2026-11-29). A fleet is a formation at sea:
// a squadron of one kind of ship, of a country, under orders, fought on the same days as the troops ashore.
//   battleline   the heavy ships: galleys of war, ships of the line, battleships, a carrier's group
//   escorts      the light ships that screen the rest and hunt submarines: frigates, cruisers, destroyers
//   submarines   from 1850 on: raiders of shipping, hard to bring to battle, easy prey for escorts
//   transports   troopships: they carry land formations and put them ashore, and fight nobody
export const NAVAL_KINDS = Object.freeze(["battleline", "escorts", "submarines", "transports"]);
// The kinds a country of each era builds, in the shares its navy is raised in.
export const NAVY_MIX = Object.freeze([
  Object.freeze({ battleline: 0.5, escorts: 0.3, transports: 0.2 }),
  Object.freeze({ battleline: 0.45, escorts: 0.35, transports: 0.2 }),
  Object.freeze({ battleline: 0.3, escorts: 0.35, submarines: 0.2, transports: 0.15 }),
  Object.freeze({ battleline: 0.25, escorts: 0.4, submarines: 0.2, transports: 0.15 }),
]);
// What each kind is worth in a fight at sea, against battleline at 1: what it brings, and what it takes to sink it.
export const SEA_ATTACK = Object.freeze({ battleline: 1.6, escorts: 0.8, submarines: 1, transports: 0 });
export const SEA_DEFENCE = Object.freeze({ battleline: 1.4, escorts: 0.8, submarines: 0.6, transports: 0.4 });
// Escorts are this much better against submarines, and submarines this much better against transports and troops at sea.
export const HUNTS_SUBMARINES = 2.5;
export const PREYS_ON_SHIPPING = 2;
// Kilometres a day under way: oars, sail, steam, turbines (the old war at sea's, runtime/naval/engine.js). Submarines
// a little slower, transports a little slower again.
export const FLEET_KM = Object.freeze([130, 200, 480, 750]);
export const KIND_PACE = Object.freeze({ battleline: 1, escorts: 1.15, submarines: 0.7, transports: 0.85 });
// How near two hostile fleets come before they may meet (a fleet at sea finds another only within sight, by scouts,
// by aircraft), and how far a fleet commands the water about it: what passes there is its to stop, and a coast within
// it is closed to its enemy's shipping (the old war at sea's reach, NAVAL_REACH_KM).
export const SEA_CONTACT_KM = Object.freeze([60, 100, 180, 300]);
export const COMMAND_KM = Object.freeze([150, 300, 600, 900]);
// A fleet sent to attack goes after the enemy this many times its command away; nearer than its contact it is upon him.
export const SORTIE_COMMANDS = 3;
// A day's chance that hostile fleets in contact are brought to battle: the least, and up to this much more for the
// keenest of them (by its order: KEEN), less where one of them is a submarine not looking for a fight (EVADES).
export const ENGAGE_LEAST = 0.15;
export const ENGAGE_SPAN = 0.6;
export const KEEN = Object.freeze({ attack: 1, blockade: 0.8, escort: 0.8, patrol: 0.7, sail: 0.4, transport: 0.2, port: 0.15 });
export const EVADES = 0.4;
// A battle: the strength an evenly matched side loses, before how hard it was fought; a fleet at or under SUNK_AT
// afterwards goes down, one under BREAKS_AT breaks off for its port, and so does every fleet of a side whose share of
// the battle's weight was under LOST_UNDER. A fleet that has fought is in no state to fight again for REFIT_DAYS.
export const SEA_BATTLE_LOSS = 20;
export const SUNK_AT = 10;
export const BREAKS_AT = 35;
export const LOST_UNDER = 0.42;
export const REFIT_DAYS = 14;
// Troops at sea that an enemy warship comes upon with none of their own side's warships within its command: the
// strength they lose a day to a full enemy fleet, and the same for transports caught without an escort.
export const CONVOY_LOSS = 18;
// In a port of its own side's, a fleet is made good this much strength a day.
export const DOCKYARD_PER_DAY = 1.2;
// A fleet is in port within this of one of its side's harbours.
export const PORT_KM = 30;
// What a transport carries: land formations a transport fleet at full strength lifts.
export const TRANSPORT_LIFT = Object.freeze([4, 6, 10, 12]);
// The formations a fleet stands for, as a navy is raised: a country's navy is a fleet for so many points of its
// weight, and never more than so many.
export const FLEETS_PER_POINT = 0.5;
export const NAVY_MOST = 24;
export const FLEETS_MOST = 4000;
// The days a fleet takes to build, by era: galleys in a season, battleships in years (a country at war builds faster
// than this in its yards: these are the war's).
export const BUILD_DAYS = Object.freeze([60, 120, 240, 300]);
// A blockade is pressed from within COMMAND_KM of the blockaded coast; the coast is read at this many places at most.
export const BLOCKADE_STATIONS = 48;

// ---- a line that gives and takes (front.js) -------------------------------------------------
// What a line holding its ground does between orders, as the old engine's did (fronts/move.js hold). Every distance
// is the old engine's own, as it stood for its third era, scaled by the era's breadth of ground taken (TAKE_KM: 10 km
// in the third era, so the old figures as they were; a half of them before 1500).
//   depth     how far from the enemy's ground a formation holding a line stands: its contact distance (CONTACT_KM)
//   outflanked  its way back to its own side's deep ground (DEEP_KM from any of the enemy's), from FROM_KM behind it
//             on, passes nearer ground the enemy has TAKEN than NECK_KM (and, the farther back, NARROW of how far
//             back): it gives a day's march of ground along that way rather than be shut in, and does not come up
//             again for GAVE_REST_DAYS
//   slide     with its own side's formations fighting SLIDE_NEAR_KM to SLIDE_FAR_KM along its line, and the enemy's
//             ground SLIDE_BAND depths off, it moves SLIDE_KM a day along its own ground toward them, never turning
//             back on itself, never nearer the enemy's ground than SLIDE_LEAST_DEPTH depths
//   come up   a line the fighting has gone on from (the enemy's ground more than COME_UP_FROM depths off) comes up a
//             day's march, to COME_UP_TO depths of it
//   fall back a formation broken goes to one place: straight back from the enemy's ground, to the first of its own
//             side's ground HOLD_BACK_TO depths from it, within FALL_BACK_SEARCH_KM; but to the nearest of its side's
//             ground it can get to where going straight back is STRAIGHT_FURTHER times as far
export const FRONT_KM_OF_TAKE = 1 / 10;
export const DEEP_KM = 80;
export const OUTFLANKED_FROM_KM = 16;
export const OUTFLANKED_NECK_KM = 12;
export const OUTFLANKED_NARROW = 0.75;
export const GAVE_REST_DAYS = 5;
export const SLIDE_NEAR_KM = 30;
export const SLIDE_FAR_KM = 75;
export const SLIDE_KM = 6;
export const SLIDE_BAND = Object.freeze([0.8, 3.5]);
export const SLIDE_LEAST_DEPTH = 0.7;
export const COME_UP_FROM = 3.5;
export const COME_UP_TO = 2;
export const HOLD_BACK_TO = 1.1;
// A front that goes forward as a front (front.js keepTheFront), each formation by itself:
//   its rank  a formation conquering looks to those of its side conquering within RANK_KM of it, those abreast of it
//             the more; where it stands farther forward along its own way than they do by more than RANK_SLACK_KM, it
//             waits, more the farther, over RANK_BAND_KM to all but RANK_LEAST of its day: those that slip through do not
//             run on as fingers, they hold the breach until the rest come up
//   its room  with more of its side within SPREAD_ROOM_KM on one hand than the other, it eases its way over toward the
//             emptier, ROOM_KM a day at most, to as far as a line's gap (tasks.js LINE_GAP)
//   steering  strong defenders ahead of it within STEER_KM press its way aside, toward the weaker ground, by
//             STEER_PRESS of a day's room
export const RANK_KM = 100;
export const RANK_SLACK_KM = 8;
export const RANK_BAND_KM = 16;
export const RANK_LEAST = 0.2;
export const SPREAD_ROOM_KM = 24;
export const ROOM_KM = 3;
export const STEER_KM = 35;
export const STEER_PRESS = 0.3;
// An order to take or attack its staff (or a general) gave is given up where in STALL_DAYS its formations have gone
// forward less than STALL_KM and their side has taken less of the order's ground than they would have going STALL_KM
// forward along their fronts (front.js watchStalls: they go back to their staff's plan, which looks again the next
// day); one nobody gave again in ATTACK_LAPSE_DAYS lapses. (The old engine's, fronts/battle.js, orders.js, watched six
// days; with breakthroughs slower, FIGHT_LOSS, a push that wears its way forward is given a fortnight's grace less two
// days.) Formations breaching a fortified line, or sent by the story, are never stalled.
export const STALL_KM = 4;
export const STALL_DAYS = 12;
export const ATTACK_LAPSE_DAYS = 120;
export const FALL_BACK_SEARCH_KM = 52;
export const STRAIGHT_FURTHER = 1.6;

// ---- ground nearly shut in, and pockets (pockets.js) --------------------------------------
// Of eight ways out of the place a formation stands on its own side's ground, each looked along to GRIP_KM (scaled as
// the line's distances are, FRONT_KM_OF_TAKE): where SQUEEZED_CLOSED of them meet ground that is not its side's (the
// enemy's, the sea, a country outside the war), SQUEEZED_ENEMY of them the enemy's, it is squeezed: cut off in all but
// name, and it wastes SQUEEZED_LOSS a day. Where POCKET_CLOSED are shut and no supply reaches it, it is in a pocket:
// it fights at POCKET_ATTACK and POCKET_DEFENCE of itself, wastes POCKET_LOSS a day, and after POCKET_DAYS of it gives
// itself up where the enemy is at hand.
export const GRIP_KM = 40;
export const SQUEEZED_CLOSED = 6;
export const SQUEEZED_ENEMY = 4;
export const POCKET_CLOSED = 7;
export const SQUEEZED_LOSS = 1;
export const POCKET_LOSS = 2;
export const POCKET_ATTACK = 0.7;
export const POCKET_DEFENCE = 0.75;
export const POCKET_DAYS = 10;
// The staff of a country nobody plays draws its formations in on a pocket of the enemy's from round it: those within
// CLOSE_KM (scaled), the nearest first, each from a way that is no nearer another's than CLOSE_APART_COS (the cosine of
// the angle between them), until it has CLOSE_ODDS of what is in the pocket, or CLOSE_MOST have gone.
export const CLOSE_KM = 150;
export const CLOSE_APART_COS = 0.5;
export const CLOSE_ODDS = 2;
export const CLOSE_MOST = 8;
// A breakthrough: an enemy formation on a country's own land with that country's ground on BREAKTHROUGH_ENCLOSED of
// the eight points of the compass at BREAKTHROUGH_RING_KM round it is a spearhead, and its staff answers it the day it
// sees it (and again while it lasts, BREAKTHROUGH_LOOK_DAYS apart), between its looks: every formation of its own free
// to go that is not outmatched where it stands (its side's worth within BREAKTHROUGH_ODDS_KM at least
// BREAKTHROUGH_COUNTER_ODDS of the enemy's) counter-attacks it.
export const BREAKTHROUGH_RING_KM = 40;
export const BREAKTHROUGH_ENCLOSED = 5;
export const BREAKTHROUGH_ODDS_KM = 50;
export const BREAKTHROUGH_COUNTER_ODDS = 0.8;
export const BREAKTHROUGH_LOOK_DAYS = 3;
export const BREAKTHROUGH_REACH_KM = 120;

// ---- a player's order as an intent (intent.js) ------------------------------------------
// How far to either side of its own way a formation of a player's order may go, and how far it may walk in all on
// one errand off it, in days of an infantry march of its era: the faster the age, the wider the room.
export const CORRIDOR_MARCHES = 1.5;
export const DETOUR_MARCHES = 3;
// The most days one errand off its way lasts, and the share of an order's formations that may be off it at once.
export const DETOUR_DAYS_MOST = 8;
export const DETOUR_SHARE_MOST = 1 / 3;
// The odds a formation wants to go to the help of one of its own that is under attack or stuck: an even fight
// (to strike an enemy beside its way it wants the staff's, STAFF_ATTACK_ODDS).
export const SUPPORT_ODDS = 1;
// Enemy ground is as good as surrounded when this share of the ways out of it meets its enemy's ground (or the sea,
// or a country outside the war), and at least RING_OURS_LEAST of them its enemy's.
export const RING_CLOSED_LEAST = 0.6;
export const RING_OURS_LEAST = 0.3;
// A formation that has come this much farther than the slower part of its group's line (in kilometres, as a share
// of LINK_KM; the slower part: where the line stands but for the COHERE_BEHIND of it farthest back) begins to wait
// for it, and over this much more it all but stands; it never waits more than COHERE_WAIT_MOST of a day.
export const COHERE_BEHIND = 1 / 3;
export const COHERE_SLACK = 3 / 4;
export const COHERE_BAND = 1 / 2;
export const COHERE_WAIT_MOST = 0.85;
