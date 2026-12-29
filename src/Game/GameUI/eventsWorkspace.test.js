import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createEventFlagLookup,eventReaderMode,eventMatchesSearch} from "./eventsWorkspace.js";
import {revealedEventCards} from "./turnReveal.js";
import {filterOlderEvents} from "./olderEventHistory.js";
const e=[{id:"a",date:"1912-01-01",title:"First",description:"A long introduction.\n\n"+"Detailed text. ".repeat(1200)+"ENDMARKER",tags:["Politics"]},{id:"b",date:"1912-01-01",title:"Second"},{id:"c",date:"1912-01-02",title:"Unseen secret",description:"Secret"}];
test("reading modes preserve live reveal and offered events",()=>{
 assert.equal(eventReaderMode("compact",true),"standard");
 assert.equal(eventReaderMode("compact",false),"compact");
 assert.equal(eventReaderMode("expanded",true),"expanded");
 assert.equal(eventReaderMode("unknown",false),"standard");
});
test("search matches long prose and categories, never expands reveal prefix or mutates ledger",()=>{
 const before=structuredClone(e);
 assert.ok(eventMatchesSearch(e[0],"ENDMARKER"));
 assert.deepEqual(filterOlderEvents(e,"endmarker"),[e[0]]);
 assert.deepEqual(revealedEventCards(e,2).filter(x=>eventMatchesSearch(x,"secret")),[]);
 assert.deepEqual(filterOlderEvents(e,"Politics"),[e[0]]);
 assert.deepEqual(e,before);
});
test("each event has its date and impacts before the headline, not a separate heading",()=>{
 const src=readFileSync(new URL("./time.jsx",import.meta.url),"utf8"),css=readFileSync(new URL("./eventsWorkspace.css",import.meta.url),"utf8");
 const card=src.slice(src.indexOf("const EventCard ="),src.indexOf("// Opens the standalone interactive event panel"));
 assert.ok(card.indexOf('className="oh-events-card-meta"')<card.indexOf('className="oh-events-card-title"'));
 assert.match(card,/formatDate\(event.date\)/);
 assert.match(css,/--events-width: clamp\(27rem,34vw,37.5rem\)/);
 assert.match(css,/--events-width: 68rem/);
 assert.doesNotMatch(css,/Georgia/);
});
test("workspace scoped to Events, mobile viewport and drawer offset; full markdown and reveal controls retained",()=>{
 const src=readFileSync(new URL("./time.jsx",import.meta.url),"utf8"),css=readFileSync(new URL("./eventsWorkspace.css",import.meta.url),"utf8");
 assert.match(src,/eventMode=\{mode\}/);assert.match(src,/className=\{eventMode \? "oh-events-workspace"/);
 assert.match(src,/revealedEventCards\(record\?\.events, visibleEventCount, categoryFilter\)\s*\.filter/);
 assert.match(src,/events=\{visibleEvents\} listRef=\{listRef\}/);assert.match(src,/events=\{pageEvents\} listRef=\{listRef\}/);
 assert.match(src,/const collapsed = compact && !compactOpen && !forceOpen && !footer/);
 assert.match(src,/onClick=\{\(\) => onRevealNextEvent\(\)\}/);
 assert.match(src,/onClick=\{\(\) => onRevealAll\?\.\(\)\}/);
 assert.match(css,/--oh-right-drawer-safe-offset/);assert.match(css,/--oh-app-height/);assert.match(css,/min-height:44px/);
 assert.match(css,/max-width:76ch/);assert.doesNotMatch(css,/line-clamp/);
});

test("event flags use structured identity, not display text or non-polity links",()=>{
 const world={polityOverrides:{"stable-latvia":{name:"Republic of Latvia",mapRefs:{gadm0:["LVA"]}},"new-state":{name:"New Republic"}},regionOwnershipOverrides:{"r1":"stable-latvia","r2":"new-state"}};
 const flag=createEventFlagLookup(world,{"stable-latvia":"data:image/png;base64,custom"});
 assert.equal(flag({kind:"polity",polityRef:"stable-latvia",label:"Renamed Latvia"}),"data:image/png;base64,custom");
 assert.equal(flag({kind:"city",polityRef:"stable-latvia"}),null);
 assert.equal(flag({kind:"polity",label:"Republic of Latvia"}),null);
 assert.equal(flag({kind:"polity",polityRef:"new-state"}),null);
 assert.equal(createEventFlagLookup(world,{})({kind:"polity",polityRef:"stable-latvia"}),"https://flagcdn.com/lv.svg");
 const exile={...world,regionOwnershipOverrides:{"r2":"new-state"}};
 assert.equal(createEventFlagLookup(exile,{})({kind:"polity",polityRef:"stable-latvia"}),null);
 assert.equal(createEventFlagLookup(exile,{"stable-latvia":"data:image/png;base64,chosen"})({kind:"polity",polityRef:"stable-latvia"}),"data:image/png;base64,chosen");
 assert.equal(createEventFlagLookup(world,null)({kind:"polity",polityRef:"stable-latvia"}),null);
});

test("interactive event offer visually quotes the untranslated title without changing the translated suffix",()=>{
 const src=readFileSync(new URL("./cheats.jsx",import.meta.url),"utf8");
 assert.match(src,/<span data-no-translate>&quot;\{offeredTitle \|\| cleanEventText\(offer\.eventId\)\}&quot;<\/span> is offered now\./);
});
test("history switch can use available width before wrapping and retains short-height scrolling",()=>{
 const css=readFileSync(new URL("./eventsWorkspace.css",import.meta.url),"utf8");
 assert.match(css,/\.oh-events-history-switch\s*\{[^}]*flex:1 1 min-content;[^}]*max-width:max-content;/);
 assert.match(css,/@media\(max-height:480px\)\s*\{[\s\S]*?\.oh-events-toolbar\s*\{[^}]*flex-wrap:nowrap;[^}]*overflow-x:auto;[^}]*\}[\s\S]*?\.oh-events-history-switch\s*\{[^}]*flex:0 0 auto;/);
});

test("archive search uses multilingual structured country names as well as the visible text", async () => {
  const { searchNewsArchive } = await import("./eventsWorkspace.js");
  const { matchesCountrySearch } = await import("../../runtime/countrySearch.js");
  const visible = [{ title: "Port opens", concerns: ["Kazakhstan"] }, { title: "Other", concerns: ["Turkey"] }];
  assert.deepEqual(searchNewsArchive(visible, "казах", matchesCountrySearch), [visible[0]]);
  assert.deepEqual(searchNewsArchive(visible, "哈萨克斯坦", matchesCountrySearch), [visible[0]]);
  assert.deepEqual(searchNewsArchive(visible, "port", matchesCountrySearch), [visible[0]]);
  assert.deepEqual(searchNewsArchive(visible, "no match", matchesCountrySearch), []);
});
