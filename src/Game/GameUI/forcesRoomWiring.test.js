/*! Open Historia — the war room on the forces engine: where it is wired into the game: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/forcesRoomWiring.test.js
//
// The room's parts are tested where they live (runtime/forces/ops, Map/
// forcesTreeShapes, forcesFeatures). This is what holds them together: that
// the room is always there, in the game's own style, with its tool bar laid
// out as it always was; what it reads and what it writes through; and which
// game is fought on the forces engine. The components cannot be loaded under
// plain node, so where they are wired is read as text.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { forcesAllowed, forcesOn, onOldBattlefields } from "../AI/frontsGate.js";
import { emptyForces, withFormations } from "../../runtime/forces/state.js";
import { FORCES_TOOLS, WAR_ROOM_TOOLS, closeWarRoom, getWarRoom, openForcesRoom, openWarRoom, setWarRoom, takeTool } from "../Map/warRoomStore.js";
import { armiesOf, callUpTownNear, kindCounts, ordersOf, ownFormations, placeNamer, unlaidCount } from "./forcesRoomData.js";
import { applyForcesOp } from "../../runtime/forces/ops.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import * as look from "./warRoomLook.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").replace(/\r\n/g, "\n");
const main = read("main.jsx");
const panel = read("forcesRoom.jsx");
const rail = read("forcesRail.jsx");
const oldRail = read("warRoomRail.jsx");

test("the war room is always there: its button does not wait for a battlefield, and is one of the game's own", () => {
  // In every game that is entered, where the land war is the forces engine's.
  assert.match(main, /const forcesRoom = gameEntered && forcesAllowed\(\);/);
  assert.match(main, /\{forcesRoom && <ForcesRoomButton open=\{warRoomShown\} isMobile=\{isMobile\} onToggle=\{toggleWarRoom\} \/>\}/);
  assert.match(main, /\{shouldLoadWarRoom && forcesRoom && \(\s*<LazyForcesRoomPanel\s+open=\{warRoomShown\}/);
  assert.match(main, /const LazyForcesRoomPanel = lazy\(\(\) =>\s*import\("\.\/forcesRoom\.jsx"\)/, "nothing of it loads until it is opened");
  // It stands where the war room's button stood, and Search begins beyond it.
  assert.match(main, /<Search mapRef=\{mapRef\} besideWarRoom=\{forcesRoom \|\| hasFronts\} \/>/);
  const from = main.indexOf("const ForcesRoomButton = ");
  const button = main.slice(from, main.indexOf("\n};\n", from));
  assert.match(button, /\.\.\.baseStyle,/, "the HUD's own glass");
  assert.match(button, /isMobile \? `\$\{DOCK_LEFT_REM\}rem` : dock\.besideDockLeft\}/);
  assert.match(button, /background: open\s*\? "var\(--oh-ui-glass-active, rgba\(255,255,255,0\.085\)\)"\s*: "var\(--oh-ui-glass-pill, rgba\(35,35,39,0\.53\)\)",/, "as the advisor's button is");
  assert.doesNotMatch(button, /brushedMetal|backgroundImage|#a8181e/, "no red metal");
  assert.match(button, /data-oh-war-room-button=""/);
});

test("what the room tells the player goes through the translation: an order refused, a problem, never kept from it", () => {
  // The translation leaves alone all that lies under [data-no-translate] (runtime/translator.js): names, not the
  // game's own sentences. The room's refusals ("There is no land there.") were under it, in English in every language.
  for (const file of ["forcesRoom.jsx", "forcesRail.jsx", "forcesGeneral.jsx"]) {
    const alerts = read(file).match(/<[A-Za-z]+\b[^>]*role="alert"[^>]*>/g) ?? [];
    assert.ok(alerts.length > 0, `${file} says something`);
    for (const tag of alerts) assert.doesNotMatch(tag, /data-no-translate/, `${file}: ${tag}`);
  }
});

test("the commander is given the war from the head of the drawer, and the change goes where the advisor's menu's does", () => {
  assert.match(panel, /<ForcesCommand game=\{game\} navies=\{navies\} air=\{aircraft\} fighting=\{!!relations\?\.fights\(player\)\}/);
  assert.match(panel, /divisions=\{domain === "land" \? mine : null\} orders=\{liveOrders\} select=\{pickArmy\}/);
  const command = read("forcesCommand.jsx");
  assert.match(command, /onToggle=\{\(\) => change\(\{ war: !on \}\)\}/);
  assert.match(command, /await changeAutopilot\(op\);/);
  assert.match(read("advisor.jsx"), /import \{ changeAutopilot \} from "\.\/autopilotWrites\.js";/);
  assert.match(read("autopilotWrites.js"), /requestFromHost\("autopilot", \{ op \}\)/);
});

test("the room's accent, where the theme does not give one, is the game's: #2bc1f3", () => {
  assert.equal(look.AMBER, "#2bc1f3");
  for (const file of ["forcesRoom.jsx", "forcesRail.jsx", "forcesGeneral.jsx", "forcesPlates.jsx"]) {
    for (const [, fallback] of read(file).matchAll(/--oh-ui-accent,\s*([^)]+)\)/g)) assert.ok(["#2bc1f3", "${AMBER}"].includes(fallback.trim()), `${file}: ${fallback}`);
  }
});

test("the room is in the game's own style: glass and flat grey, nothing of steel, and no gradient anywhere", () => {
  for (const file of ["forcesRoom.jsx", "forcesRail.jsx", "forcesPlates.jsx", "warRoomLook.js"]) {
    const text = read(file);
    assert.doesNotMatch(text, /(?:linear|radial|conic)-gradient\s*\(|create(?:Linear|Radial|Conic)Gradient/, `${file} has a gradient`);
    assert.doesNotMatch(text, /from "\.\/(?:warRoomTheme|roughMetal|brushedMetal)\.js"/, `${file} still wears the old look`);
    assert.doesNotMatch(text, /purple|violet|#[89a-f][0-9a-f]5cf6|rgba?\((?:1[2-9]\d|2\d\d), ?\d{1,2}, ?2[0-5]\d/i, `${file} has purple in it`);
  }
  // The plates that stand beside the rail read their look from the same place.
  for (const file of ["warRoomFortify.jsx", "warRoomFleets.jsx", "warRoomWings.jsx"]) assert.match(read(file), /from "\.\/warRoomLook\.js";/);
  // The look: the game's glass for what has the map behind it, a darker grey with a lighter edge for what is chosen.
  assert.deepEqual(look.plateStyle(), { backgroundColor: "var(--oh-hud-bg-strong)", backdropFilter: "var(--oh-hud-blur)", WebkitBackdropFilter: "var(--oh-hud-blur)" });
  assert.equal(look.keyStyle(true, false).background, "rgba(0,0,0,0.42)");
  assert.equal(look.keyStyle(true, false).border, "1px solid rgba(255,255,255,0.28)");
  assert.equal(look.keyStyle(true, false).color, "#f4f4f5");
  assert.equal(look.keyStyle(false, false).border, "1px solid var(--oh-grey-border)");
  assert.equal(look.linkStyle.color, "#2bc1f3", "the accent for what can be pressed in a line");
  assert.deepEqual(look.rivetStyle(), { display: "none" }, "there are no rivets on glass");
  // The drawer is a drawer of the game's, as the country's is.
  assert.match(panel, /backgroundColor: "rgba\(24, 24, 27, 0\.95\)",\s*backdropFilter: "blur\(8px\)",/);
  assert.match(read("countryPanel.jsx"), /backgroundColor: "rgba\(24, 24, 27, 0\.95\)",\s*backdropFilter: "blur\(8px\)",/);
});

test("the tool bar keeps its layout: a rail at the left edge, a count at its head, a key a tool, a rule a group, a tab to tuck it", () => {
  // The same sizes and the same place as the rail it takes after.
  assert.match(rail, /import \{[^}]*\bRAIL_WIDTH\b[^}]*\} from "\.\/warRoomRail\.jsx";/);
  assert.match(rail, /const KEY_SIZE = "3\.05rem";/);
  assert.match(oldRail, /const KEY_SIZE = "3\.05rem";/);
  for (const text of [rail, oldRail]) {
    assert.match(text, /left: 0,/);
    assert.match(text, /transform: out \? "translateX\(0\)" : "translateX\(-100%\)",/);
    assert.match(text, /aria-expanded=\{!tucked\}/);
    assert.match(text, /flexDirection: "column",\s*alignItems: "center",\s*gap: "0\.28rem",/);
    assert.match(text, /flexDirection: "column",\s*fontFamily: [^\n]+\n(?:\s*\/\/[^\n]*\n)*\s*fontSize: "0\.5\d?rem",\s*fontWeight: 700,\s*gap: "0\.16rem",/, "a key is a picture over a word");
    if (text === rail) {
      assert.match(text, /minHeight: KEY_HEIGHT,/, "translated labels can grow beyond the usual key height");
      assert.match(text, /whiteSpace: "normal", overflowWrap: "anywhere"/, "a long label wraps inside its key");
    } else assert.match(text, /height: KEY_SIZE,/);
    assert.match(text, /role="toolbar"\s*aria-label="Troop tools"\s*aria-orientation="vertical"/);
    assert.match(text, /data-oh-war-room-rail-tab=""/);
    assert.match(text, /data-oh-war-room-hint=""/);
    assert.match(text, />Troops<\/div>/);
  }
  // Its keys, top to bottom, with a rule between each group: picking and moving; the mode troops are in; where
  // they are sent; what an army is made of; what is built and what sails.
  const keys = [...rail.matchAll(/<RailKey label="([^"]+)"|<(Rule) \/>/g)].map((match) => match[1] ?? "|");
  assert.deepEqual(keys, ["Select", "Move", "Advance", "Formation", "|", "At ease", "Station", "Defend", "Attack", "Conquer", "|", "Take", "Fall back", "Release", "Withdraw", "|", "Call up", "Army", "Wings", "|", "Fortify", "Fleets", "Supply"]);
  // What troops do is their mode, a key each, and the key of the mode those picked out are all in is lit. Only
  // conquering takes ground; moving takes none.
  assert.match(rail, /label="Move" title="Move: draw the way the formations picked out are to go, and they go along it to its end"/);
  assert.match(rail, /label="Conquer" title="Conquer: these formations take the ground they cover, and fight what bars their way" on=\{mode === "conquer"\} disabled=\{locked \|\| none\} onClick=\{\(\) => onMode\("conquer"\)\}/);
  assert.match(rail, /label="Attack" title="Attack: these formations go for the enemy's troops and fight them\. No ground is taken" on=\{mode === "attack"\}/);
  assert.match(rail, /label="At ease" title="At ease: these formations take no ground, start no fight and hold no line" on=\{mode === "ease"\}/);
  assert.match(panel, /const setMode = async \(mode, \{ warned = false \} = \{\}\) => \{[\s\S]*?setAsking\(null\);\s*await act\(\{ op: "mode", units: pickedOwn, mode \}\);\s*\};/);
  // A way drawn with Move is the way they go, by each place on it in turn, to its end; forming up along a line is the
  // Formation tool's. Its places over the water are brought ashore first (runtime/forces/ashore.js).
  assert.match(panel, /const drawn = way\.length >= 2 \? formationWay\(way, \{ measure: atlasRef\.current\?\.measure \}\) : null;[\s\S]*?const kept = atlas \? wayAshore\(atlas, drawn \? drawn\.way : \[way\[way\.length - 1\]\]\)[\s\S]*?const to = kept\[kept\.length - 1\];\s*const via = wayFromBody\(kept\.slice\(0, -1\), to, body, atlas\?\.measure\);\s*await giveOrderRef\.current\(via\.length > 0 \? \{ kind: "move", to, via \} : \{ kind: "move", to \}\);/);
  assert.doesNotMatch(panel, /kind: "move", path:/);
  assert.match(read("../Map/ForcesTools.jsx"), /reportWarRoomWay\("move", points\.length >= 2 && length >= WAY_LEAST_PX \? points\.map\(home\) : \[home\(points\[points\.length - 1\]\)\], \{\}\);/);
  // What a key cannot do it says why, and the plate beside the rail speaks only while there is something to say.
  assert.match(rail, /const says = shown && tool !== "border" && !frontRibbon && \(turnRunning \|\| drawing \|\| !none \|\| Boolean\(notice\) \|\| supply\);/);
  assert.match(rail, /\{turnRunning && <>A turn is being resolved\. Orders are taken once it has landed\.<\/>\}/);
  assert.match(rail, /setWarRoom\(\{ rail: Math\.round\(railRef\.current\?\.getBoundingClientRect\(\)\.right \?\? 0\) \}\)/);
  // The rail only shows and asks: it writes nothing itself.
  assert.doesNotMatch(rail, /sendForcesOp|mutateWorldState|writeWorldState/);
  assert.match(panel, /<ForcesRail\s+shown=\{railShown\}\s+top=\{railTop\}/);
  assert.match(panel, /const railShown = open && begun && \(!isMobile \|\| foldedNow\) && tool !== "flightRegion";/);
});

test("Advance: an arrow dragged on the map, an arrow a formation drawn while it is dragged, and one order through the same door as any order", () => {
  // "there should be an advance order that draws arrows for each troop individually" (the owner, 2026-11-26).
  assert.match(rail, /label="Advance" title="Advance: [^"]+" on=\{tool === "advance"\} disabled=\{locked \|\| none\} onClick=\{\(\) => onTool\("advance"\)\}><AdvanceArrowsIcon \/>/, "it needs formations picked out");
  assert.match(rail, /const KEY_HEIGHT = `clamp\(2\.2rem, calc\(\(100vh - 19\.5rem\) \/ 20\), \$\{KEY_SIZE\}\)`;/, "every key still in sight, one more of them");
  const tools = read("../Map/ForcesTools.jsx");
  assert.match(tools, /const pushing = tool === "advance";/);
  assert.match(tools, /setWarRoom\(\{ advance: drawn \}\);/, "while it is dragged the room is told where");
  assert.match(tools, /reportWarRoomWay\("advance", \[\[homeLng\(done\.from\[0\]\), done\.from\[1\]\], \[homeLng\(placeAt\(point\)\[0\]\), placeAt\(point\)\[1\]\]\], \{\}\);/);
  // Each one's arrow is drawn as it is dragged, from the same reading the order is given by, as one GeoJSON source.
  const layers = read("../Map/AdvanceLayers.jsx");
  // (With who holds each region, each arrow goes straight out from its own stretch of the front: advance.js.)
  assert.match(layers, /const plan = advanceFor\(\{ drawn: \[dragged\.from, dragged\.to\], forces, player, picked, atlas: view\?\.atlas \?\? null, landOf: view\?\.landOf \?\? null \}\);/);
  assert.match(layers, /<Source id="forces-advance-source" type="geojson" data=\{data\}>/);
  assert.match(read("../Map/MapScene.jsx"), /<ForcesLayers \/>\s*<AdvanceLayers \/>\s*<ForcesTools \/>/);
  assert.match(panel, /const plan = advanceFor\(\{ drawn: way, forces: forcesRef\.current, player: playerRef\.current, picked: pickedRef\.current, atlas: atlasRef\.current, landOf: landOfRef\.current \}\);\s*const order = advanceOrder\(plan\);/);
  assert.match(panel, /await giveOrderRef\.current\(order\);/);
  // Its end is asked about as any place an order sends troops is (the question of leave).
  assert.match(panel, /: Array\.isArray\(order\.path\) \? \[\.\.\.order\.path, \.\.\.Object\.values\(order\.slots \?\? \{\}\)\] : Object\.values\(order\.slots \?\? \{\}\);/);
  // In the order list, by which way and how far, never by an id.
  assert.match(panel, /if \(order\.kind === "move" && order\.arrows\) return <AdvanceWords order=\{order\} \/>;/);
  assert.match(panel, /if \(way === "north-east"\) return <>Advance north-east about \{km\} km<\/>;/);
});

test("the room writes through its own seam, and a shared game's host writes the same op for the asker's country only", () => {
  assert.match(panel, /return await sendForcesOp\(op, \{ turnRunning: isSimulationBusy, fieldable, men: peopleMen \}\);/);
  assert.doesNotMatch(panel, /mutateWorldState|writeWorldState|readWorldState\(/, "the panel never writes the world itself");
  const writes = read("../../runtime/forcesWrites.js");
  // (An order one of the player's generals gave for him is told as the general's: forcesGeneralWiring.test.js.)
  assert.match(writes, /if \(inSharedGame\(\)\) \{\s*const answer = await requestFromHost\("forces", \{ op: sent, \.\.\.\(general \? \{ general: true \} : \{\}\) \}\);/);
  assert.match(writes, /if \(turnRunning\(\)\) throw new Error\(FORCES_TURN_RUNNING\);/);
  assert.match(writes, /const result = applyForcesOp\(world\?\.forces, sent, \{ separateBatches: industrialCampaign\(world, game\), player: game\?\.country, date: game\?\.gameDate \|\| game\?\.startDate, fieldable, men, by: general \? "general" : "player", era: eraOf\(String\(game\?\.gameDate \?\? ""\), eraSettingOf\(world\)\), atWar: atWarWith\(world\?\.wars, game\?\.country\), unitTypes: armsOf\(world, .*?\)\.unitTypes \}\);/);
  const host = read("../../multiplayer/host/gameHost.js");
  assert.match(host, /forces: async \(connection, \{ op, general \}, seat, \{ store \}\) => \{\s*if \(round\.status\(\)\.phase === "resolving"\) return "The round is being resolved: orders are taken once it has landed\.";\s*const sent = cleanForcesOp\(op\);/);
  assert.match(host, /const result = applyForcesOp\(world\?\.forces, sent, \{ player: seat\.country, date: clean\(game\?\.gameDate\), fieldable, men, by: general === true \? "general" : "player", era: eraOf\(clean\(game\?\.gameDate\), eraSettingOf\(world\)\), atWar: atWarWith\(world\?\.wars, seat\.country\), unitTypes: armsOf\(world, .*?\)\.unitTypes \}\);/, "whose formations they are is the seat's country");
  assert.match(read("../../multiplayer/game/messages.js"), /forces: obj\(\{ t: literal\("forces"\), id: REQUEST_ID, op: json\(4\), general: bool\(\) \}, \["general"\]\),/);
  // Troops are sent onto ground they have no leave to be on only on the player's word.
  // (Several orders given at once are asked about once: every country whose ground any of them goes onto.)
  assert.match(panel, /if \(!relations\.mayEnter\(player, holder\) && !relations\.mayEnter\(player, land\)\) \{\s*const whose = holder \|\| land;\s*if \(!barred\.has\(nameKey\(whose\)\)\) barred\.set\(nameKey\(whose\), whose\);/);
  assert.match(panel, /if \(barred\.size > 0\) \{\s*setAsking\(\{ orders, holders: \[\.\.\.barred\.values\(\)\] \}\);\s*return;/);
  assert.match(panel, /await act\(\{ op: "order", \.\.\.order, units, \.\.\.\(asked \? \{ trespass: true \} : \{\}\) \}\)/);
  // A formation drawn names its own formations, and each one's own place is asked about too.
  assert.match(panel, /const given = orders\.map\(\(order\) => \(\{ order, units: Array\.isArray\(order\.units\) \? order\.units : pickedRef\.current \}\)\)/);
  assert.match(panel, /const giveOrder = useCallback\(\(order, options\) => giveOrders\(\[order\], options\), \[giveOrders\]\);/, "one order is given as several are");
  assert.match(panel, /\.\.\.order\.path, \.\.\.Object\.values\(order\.slots \?\? \{\}\)\]/);
  // And every place on a way drawn with Move, not only its end.
  assert.match(panel, /const places = Array\.isArray\(order\.to\) \? \[\.\.\.\(order\.via \?\? \[\]\), order\.to\] :/);
});

test("troops that would go conquering or attacking against a country at peace are said first, and go on the player's word, starting no war", () => {
  // "annexing a region or taking territory shouldnt by default start war, that should be something the ai is asked if
  // they declare war because of it" (the owner, 2026-11-26). Said before the question of leave: whose ground or troops
  // it goes against (runtime/forces/parties.js), and who is bound to defend them.
  const giving = panel.slice(panel.indexOf("const giveOrders = useCallback("), panel.indexOf("const giveOrderRef = useRef(giveOrder);"));
  assert.match(giving, /const said = incursionsFor\(\{ order, formations: units\.map\(\(id\) => mineById\.get\(id\)\)\.filter\(Boolean\), orders: liveOrders, reading: readingOf\(\) \}\);\s*gatherIncursions\(found, said\.incursions\);/, "over all the orders given together");
  assert.match(giving, /setAsking\(\{ orders, conquering, incursions: incursions\.map\(\(entry\) => \(\{ \.\.\.entry, allies: alliesCalledFor\(world, \[player\], \[entry\.name\]\)\.map\(\(ally\) => ally\.ally\) \}\)\) \}\);/);
  assert.ok(giving.indexOf("incursionsFor(") < giving.indexOf("relations.mayEnter("), "said before leave is asked");
  // "I sent my troops to invade mexico in conqour mode but no territory was taken" (the owner, 2026-11-26): by the
  // engine's one rule, from the modes the formations will be in under the order (a move keeps theirs), not its kind.
  const rule = panel.slice(panel.indexOf("const incursionsFor = ("), panel.indexOf("const IncursionWarning = ("));
  assert.match(rule, /const modes = formations\.map\(\(formation\) => \(order \? modeForOrder\(order\.kind, modeOf\(formation\)\) : mode\)\);/);
  assert.match(rule, /if \(!pressingModes\(modes\)\) return \{ incursions: \[\], conquering: false \};/);
  assert.match(rule, /if \(order\) add\(incursionsOf\(order, \{ \.\.\.reading, modes \}\)\);/);
  assert.match(rule, /add\(incursionsWhere\(formations\.map\(/, "and where they stand already");
  assert.match(rule, /conquering: modes\.includes\("conquer"\)/);
  // A mode that takes ground or seeks a fight, given to formations on a neutral's ground (or under an order that
  // sends them onto it), is said first the same way; Go puts it.
  const moding = panel.slice(panel.indexOf("const setMode = async ("), panel.indexOf("const releasePicked = "));
  assert.match(moding, /const \{ incursions, conquering \} = incursionsFor\(\{ mode, formations: pickedBody, orders: liveOrders, reading: readingOf\(\) \}\);/);
  assert.match(moding, /setAsking\(\{ mode, units: pickedOwn, conquering, incursions: /);
  assert.match(moding, /if \(asking\?\.orders\) giveOrders\(asking\.orders, \{ warned: true \}\);\s*else if \(asking\?\.mode\) \{\s*setAsking\(null\);\s*act\(\{ op: "mode", units: asking\.units, mode: asking\.mode \}\);/);
  assert.match(panel, /onMode=\{setMode\}/);
  assert.match(giving, /if \(!asked && !warned && ground && player\) \{/);
  // Nothing declares a war here: the order is given as any order is, and the next skip is asked.
  assert.doesNotMatch(panel, /sendPeaceAnswer|declareWar|"declare"/);
  // In the room's own style, beside the rail: names, never ids. Go gives the order; Cancel, nothing.
  assert.match(panel, /\{railShown && asking\?\.incursions && \(/);
  assert.match(panel, /<span><Name>\{incursion\.name\}<\/Name> is not at war with you\.<\/span>/);
  assert.match(panel, /\{conquering && regions && <> Taking ground in \{regions\} may lead it to declare war\.<\/>\}/);
  assert.match(panel, /<IncursionWarning key=\{entry\.name\} conquering=\{asking\.conquering\} incursion=\{entry\} \/>/);
  assert.match(panel, /\{incursion\.allies\.length > 0 && <> Bound to defend it: <Name>\{incursion\.allies\.join\(", "\)\}<\/Name>\.<\/>\}/);
  assert.match(panel, /onClick=\{goOn\}[^>]*>Go<\/button>\s*<button type="button" className="oh-tap" onClick=\{\(\) => setAsking\(null\)\}/);
  assert.match(panel, /\{railShown && asking && !asking\.incursions && \(/, "the question of leave is the other one");
});

test("formations drawn wait beside the rail and on the map, several at once, and are ordered through the same door as any order", () => {
  // Drawn on the forces engine's own sheet; worked out together by the engine's own module; one hold order each when
  // confirmed. "you should be able to draw multiple formations and it should recheck where troops come from for the
  // other formations for max efficiency" (the owner, 2026-11-27).
  assert.match(rail, /label="Formation" title="[^"]+" on=\{tool === "formation" \|\| formed\} disabled=\{locked\} onClick=\{\(\) => onTool\("formation"\)\}/, "it needs nobody picked out");
  const tools = read("../Map/ForcesTools.jsx");
  assert.match(tools, /reportWarRoomWay\("formation", points\.map\(\(\[lng, lat\]\) => \[homeLng\(lng\), lat\]\), \{ closed: round \}\);/);
  assert.doesNotMatch(tools.slice(tools.indexOf("if (points.length < 2 || length < WAY_LEAST_PX) return;"), tools.indexOf("reportWarRoomWay(\"formation\"")), /takeTool\("pan"\)/, "the tool stays in hand for the next");
  assert.match(tools, /\{shapes\.map\(\(entry\) => \(entry\.places \?\? NONE\)\.map\(\(place\) => \{/, "every shape's ways shown");
  assert.match(panel, /const drawn = formationWay\(way, \{ closed: extra\?\.closed === true, measure: atlasRef\.current\?\.measure \}\);/);
  assert.match(panel, /return \[\.\.\.now, \{ number, shape: drawn, count: null \}\];/, "another drawn waits beside the others");
  assert.match(panel, /if \(at >= 0\) return now\.map\(\(entry, index\) => \(index === at \? \{ number: entry\.number, shape: drawn, count: null \} : entry\)\);/, "one drawn again takes its place");
  // Who goes where, for all of them together, again whenever any changes.
  assert.match(panel, /planFormations\(\{ shapes: drawnFormations\.map\(\(\{ shape, count \}\) => \(\{ shape, count \}\)\), forces, player, picked: pickedOwn, era, measure: view\?\.atlas\?\.measure, unitTypes: troopTypes \}\)/);
  assert.match(panel, /\[drawnFormations, forces, player, pickedOwn, era, view, troopTypes\],/);
  assert.match(panel, /const orders = drawnFormations\.map\(\(entry, at\) => formationOrder\(entry\.shape, formationPlans\?\.plans\[at\]\)\)\.filter\(Boolean\);\s*if \(orders\.length > 0\) await giveOrders\(orders\);/, "one Confirm, one order each, asked about together");
  assert.match(panel, /setWarRoom\(\{ formations: open && formationPlans \? drawnFormations\.map\(/);
  const plate = read("forcesFormation.jsx");
  assert.match(plate, /from "\.\/warRoomLook\.js";/);
  assert.doesNotMatch(plate, /(?:linear|radial|conic)-gradient\s*\(|purple|violet/i);
  assert.match(plate, /const name = shape\.closed \? <>Ring \{number\}<\/> : <>Line \{number\}<\/>;/, "named, never by an id");
  // Opened afresh, the room has no formation waiting.
  closeWarRoom();
  openForcesRoom();
  setWarRoom({ formations: [{ number: 1, way: [[1, 1], [2, 2]], closed: false, places: [] }] });
  assert.equal(getWarRoom().formations.length, 1);
  openForcesRoom();
  assert.deepEqual(getWarRoom().formations, []);
  closeWarRoom();
});

test("the room and the map read the engine's own reading of the game, and a game's armies are made when it is entered", () => {
  // What is shown is what the engine fights on: one reading, made by the AI stack and loaded only when asked for.
  const view = read("../Map/forcesView.js");
  assert.match(view, /import \{ forcesSettingNow \} from "\.\.\/AI\/gameplayLazy\.js";/);
  assert.match(panel, /const view = useForcesView\(\);/);
  assert.match(read("../Map/ForcesLayers.jsx"), /const view = useForcesView\(\);/);
  const lazy = read("../AI/gameplayLazy.js");
  assert.match(lazy, /export const forcesSettingNow = async \(\.\.\.args\) => \(await gameplay\(\)\)\.forcesSettingNow\(\.\.\.args\);/);
  assert.match(lazy, /export const maybeBeginForces = async \(\.\.\.args\) => \(inSharedGame\(\) \? null : \(await gameplay\(\)\)\.maybeBeginForces\(\.\.\.args\)\);/, "a page playing a shared game makes no armies: the host's does");
  assert.match(lazy, /export const forcesRehearse = hostOnly\(/);
  // Made when the game is entered, after the scenario's own fronts; and tried again when something else was at work.
  const time = read("time.jsx");
  assert.match(time, /maybeBeginForces\(\)\s*\.then\(\(outcome\) => \{\s*if \(outcome === "later"\) forcesBegunRef\.current = "";/);
  assert.match(time, /if \(Array\.isArray\(worldState\.scenarioFronts\) && worldState\.scenarioFronts\.length > 0\) \{\s*return;/);
  const gameplay = read("../AI/gameplay.js");
  const start = gameplay.indexOf("export const maybeBeginForces = ");
  const body = gameplay.slice(start, gameplay.indexOf("\n};\n", start));
  assert.match(body, /if \(!forcesAllowed\(\)\) return null;\s*if \(isSimulationBusy\(\)\) return "later";/);
  assert.match(body, /if \(scenarioFrontsPending\(world\)\) return "later";/);
  // A game that has been played on battlefields is never moved behind its player's back.
  assert.match(body, /const unplayed = \(Number\(bundle\.game\?\.round\) \|\| 1\) === 1 && normalizeArray\(world\.simulationHistory\)\.length === 0;/);
  assert.match(body, /if \(onBattlefields && !move && !unplayed\) return null;/);
  assert.match(body, /return withArmsCarried\(onBattlefields \? withTurnForces\(current, made\) : \{ \.\.\.current, forces: made\.forces, formerUnits: \[\], startingForces: null \}, armsAt\);/, "one that only begins keeps its record as it was");
  assert.match(panel, /const outcome = await maybeBeginForces\(\{ move: true \}\);/, "moved from the room, when the player says so");
  assert.match(panel, /\{moving === "sure" && \(/, "and asked twice, in the page");
  assert.doesNotMatch(panel, /window\.confirm|confirm\(/);
});

test("which game is fought on the forces engine: every one but a game still standing on the old engine's battlefields", () => {
  // (Outside a page it is off unless switched on: this is one.)
  assert.equal(forcesAllowed(), false);
  assert.equal(forcesOn({}), false);
  const [armed] = withFormations(emptyForces(), [{ owner: "Aland", kind: "infantry", lng: 1, lat: 1, strength: 100 }]);
  assert.equal(onOldBattlefields({ battlefields: [] }), false, "a game with no battlefield has nothing to move");
  assert.equal(onOldBattlefields({}), false);
  assert.equal(onOldBattlefields({ battlefields: [{ name: "The Alba Front" }] }), true);
  assert.equal(onOldBattlefields({ battlefields: [{ name: "The Alba Front" }], forces: emptyForces() }), true, "forces with nobody in them are none");
  assert.equal(onOldBattlefields({ battlefields: [{ name: "The Alba Front" }], forces: armed }), false, "a game that has its formations is on the forces engine");
  const gate = read("../AI/frontsGate.js");
  assert.match(gate, /export const forcesOn = \(world = null\) => forcesAllowed\(\) && !onOldBattlefields\(world\);/);
  assert.match(gate, /if \(stored === "off"\) return false;\s*return typeof globalThis\.window !== "undefined" && Boolean\(globalThis\.localStorage\);/, "in a page it is on unless it was switched off");
  // The turn asks with the world it is about to fight.
  assert.match(read("../AI/frontApply.js"), /land: !forcesOn\(world\),/);
  assert.match(read("../AI/forcesApply.js"), /if \(!forcesOn\(baseWorld\)\) return null;/);
});

test("Call up raises new formations, and is told apart from Formation in what it does and what is seen", () => {
  // "also the call up tool seems to do the same thing as formations" (the owner, 2026-11-26). Its plate came out
  // with whatever tool was in hand left in hand: with the Formation tool, a drag on the map under the Call up plate
  // drew a formation, and its plate took the Call up plate's place.
  assert.match(rail, /label="Call up" title="Call up: raise new formations from your country's men, in your own towns" on=\{tool === "callup"\} disabled=\{locked\} onClick=\{\(\) => onTool\("callup"\)\}><CallUpIcon \/>/);
  assert.doesNotMatch(rail, /DeployIcon/, "not the picture of counters in a row a formation has");
  // Its plate stands while its tool is in hand, and no other tool can be: one thing in hand at a time.
  assert.match(panel, /\{railShown && !draft && tool === "callup" && \(\s*<CallUpPlate/);
  assert.doesNotMatch(panel, /plate === "callup"/);
  assert.match(panel, /setWarRoom\(\{ fleets: false, aircraft: false, \.\.\.\(getWarRoom\(\)\.tool !== "select" \? \{ tool: "pan" \} : \{\}\) \}\);/, "a plate put out puts down a tool that draws");
  assert.match(panel, /if \(name === "callup" && getWarRoom\(\)\.tool !== "callup"\) \{\s*setPlate\(""\);\s*dropFormations\(\);/, "and Call up taken up puts away the formations waiting");
  // A click names the town of the player's they form up nearest, of those its call-ups form up in; the tool stays.
  const tools = read("../Map/ForcesTools.jsx");
  assert.match(tools, /if \(named !== "callup" && named !== "flightRegion"\) takeTool\("pan"\);/);
  assert.match(panel, /callUpTownNear\(stationsOf\(atlasRef\.current, playerRef\.current, \{ cities: citiesRef\.current, holderOf: holders\.holder \}\), place, atlasRef\.current\?\.measure\)/);
  // (All of one of the scenario's own troop types, where the player picks one: runtime/forces/troopTypes.js.)
  assert.match(panel, /act\(\{ op: "callup", count, \.\.\.\(destination && \{ destination \}\), \.\.\.\(callupTown \? \{ near: callupTown\.at \} : \{\}\), \.\.\.\(unitType \? \{ unitType \} : \{\}\) \}\)/, "and the op names no formations");
  const plates = read("forcesPlates.jsx");
  assert.match(plates, /onCall\(count, unitType, destination\)/);
  assert.match(plates, /data-oh-callup-destination/);
  assert.match(plates, /data-oh-callup-rally/);
  assert.match(plates, /They form up in your towns nearest <Name>\{town\}<\/Name> as the weeks pass\./, "the town by its name");
  // The town nearest the place pointed at, of the country's own.
  const stations = [{ lng: 21, lat: 52.2, name: "Warszawa" }, { lng: 19.9, lat: 50.06, name: "Kraków" }];
  assert.deepEqual(callUpTownNear(stations, [20.1, 50.3]), { at: [19.9, 50.06], name: "Kraków" });
  assert.equal(callUpTownNear([], [20.1, 50.3]), null);
});

test("the room's store: the forces engine's tools, and what is picked out by id", () => {
  for (const tool of FORCES_TOOLS) assert.ok(WAR_ROOM_TOOLS.includes(tool));
  openForcesRoom();
  assert.match(rail, /label="Front" title="Front line"/);
  assert.match(rail, /new CustomEvent\("oh:draw-front"\)/);
  setWarRoom({ frontAvailable: true });
  assert.equal(getWarRoom().frontAvailable, true);
  takeTool("border");
  setWarRoom({ border: { mode: "draw" }, clockMount: {} });
  assert.equal(getWarRoom().tool, "border");
  assert.equal(getWarRoom().border.mode, "draw");
  closeWarRoom();
  assert.equal(getWarRoom().border, null);
  assert.equal(getWarRoom().frontAvailable, false);
  assert.equal(getWarRoom().clockMount, null);
  assert.deepEqual([...FORCES_TOOLS], ["move", "advance", "take", "fallback", "formation", "callup", "border", "flightRegion"]);
  closeWarRoom();
  openForcesRoom();
  assert.equal(getWarRoom().open, true);
  assert.equal(getWarRoom().forces, true);
  assert.equal(getWarRoom().battlefield, "", "no battlefield is shown: the whole map is its ground");
  setWarRoom({ picked: ["f2", "f1"] });
  assert.deepEqual([...getWarRoom().picked], ["f2", "f1"]);
  takeTool("take");
  assert.equal(getWarRoom().tool, "take");
  takeTool("take");
  assert.equal(getWarRoom().tool, "pan", "taking up the tool in hand puts it down");
  // A battlefield's room is not the forces engine's, and nothing picked out there is carried over.
  openWarRoom("The Alba Front", 0);
  assert.equal(getWarRoom().forces, false);
  assert.deepEqual([...getWarRoom().picked], []);
  closeWarRoom();
  assert.equal(getWarRoom().open, false);
  // The old sheet leaves the forces engine's tools to the forces engine's sheet, and the scene mounts both.
  assert.match(read("../Map/WarRoomTools.jsx"), /const drawing = open && tool !== "pan" && !FORCES_TOOLS\.includes\(tool\) && !\(forcesRoom && tool === "select"\);/);
  assert.match(read("../Map/ForcesTools.jsx"), /const mine = open && \(tool === "select" \|\| FORCES_TOOLS\.includes\(tool\)\);/);
  const scene = read("../Map/MapScene.jsx");
  assert.ok(scene.includes("<ForcesLayers />") && scene.includes("<ForcesTools />"));
});

test("what the drawer reads of the player's army: its formations, its armies, its orders, and what places are called", () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "infantry", lng: 20.2, lat: 51.8, strength: 100 },
    { owner: "Aland", kind: "infantry", lng: 20.3, lat: 51.8, strength: 60, state: "fighting" },
    { owner: "Aland", kind: "armor", lng: 20.4, lat: 51.8, strength: 80, dry: 3 },
    { owner: "Borduria", kind: "infantry", lng: 21, lat: 51.8, strength: 100 },
  ]);
  const ids = made.map((formation) => formation.id);
  const context = { player: "Aland", date: "1941-06-22", fieldable: 9 };
  assert.deepEqual(ownFormations(forces, "aland").map((formation) => formation.id), ids.slice(0, 3));
  assert.deepEqual(ownFormations(forces, ""), []);
  assert.deepEqual(kindCounts(ownFormations(forces, "Aland")), [{ kind: "infantry", count: 2 }, { kind: "armor", count: 1 }]);
  const withArmy = applyForcesOp(forces, { op: "army", units: ids.slice(0, 2), name: "First Army", general: "von Bock" }, context).forces;
  const ordered = applyForcesOp(withArmy, { op: "order", kind: "take", units: ids.slice(0, 2), regions: ["B0-1"] }, context);
  const { armies, loose } = armiesOf(ordered.forces, "Aland");
  assert.equal(armies.length, 1);
  assert.deepEqual({ name: armies[0].name, general: armies[0].general, count: armies[0].count, strength: armies[0].strength, fighting: armies[0].fighting, dry: armies[0].dry }, { name: "First Army", general: "von Bock", count: 2, strength: 80, fighting: 1, dry: 0 });
  assert.deepEqual(armies[0].orders, [ordered.order.id]);
  assert.deepEqual({ count: loose.count, strength: loose.strength, dry: loose.dry, ids: loose.ids }, { count: 1, strength: 80, dry: 1, ids: [ids[2]] });
  // Orders: what stands, the newest first, with who is under it; and what became of those that ended.
  const later = applyForcesOp(ordered.forces, { op: "order", kind: "hold", units: [ids[2]] }, context);
  const off = applyForcesOp(later.forces, { op: "cancel", order: ordered.order.id }, { ...context, date: "1941-06-30" });
  const lines = ordersOf(off.forces, "Aland");
  assert.deepEqual(lines.standing.map((order) => [order.kind, order.count, order.ids]), [["hold", 1, [ids[2]]]]);
  assert.deepEqual(lines.ended.map((order) => [order.kind, order.state, order.reason]), [["take", "stopped", "called off"]]);
  assert.deepEqual(ordersOf(off.forces, "Borduria"), { standing: [], ended: [] }, "another country's orders are not the player's to read");
  // Places: a town where one is near, and the region by its own name. A region with no name of its own is known by
  // its id, which nobody is ever shown.
  const kit = worldOf({ layout: ["AB"], legend: { A: "Aland", B: "Borduria" }, step: 2 });
  const [lng, lat] = kit.place(0, 1);
  const names = placeNamer({ atlas: kit.atlas, cities: [{ name: "Brod", lng: lng + 0.1, lat }, { name: "Far Town", lng: lng + 5, lat }] });
  assert.deepEqual(names.at(lng, lat), { town: "Brod", region: "Borduria 0-1" });
  assert.deepEqual(names.at(lng - 2, lat), { town: "", region: "Aland 0-0" });
  assert.deepEqual(names.at(0, 0), { town: "", region: "" }, "the sea has no name here");
  assert.equal(names.region(kit.id(0, 1)), "Borduria 0-1");
  const unnamed = { ...kit.atlas, regions: kit.atlas.regions.map((region) => ({ ...region, name: region.id })) };
  assert.equal(placeNamer({ atlas: unnamed }).region(kit.id(0, 1)), "", "an id is never shown as a name");
  assert.equal(unlaidCount({ a: 0.2, b: 0, c: 0.5 }, (id) => id !== "c"), 2);
  assert.equal(unlaidCount(null, () => true), 0);
});
