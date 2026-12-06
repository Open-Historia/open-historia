/*! Read-only projection of the shared briefing and saved history. */
import {normalizeScenarioPrehistory,prehistoryUpdateRows} from "../../runtime/scenarioPrehistory.js";
import {normalizeFeatureSettings,normalizeScriptedEvents} from "../../runtime/gameFeatures.js";
export function briefingMetrics(value){
 const text=String(value??"");
 // Counts describe the text without altering its whitespace or Unicode.
 return {characters:Array.from(text).length,words:text.trim()?text.trim().split(/\s+/u).length:0};
}
export function historicalContextCounts(world,features){
 const history=normalizeScenarioPrehistory(world?.prehistory,{draft:true});
 const raw=features?.worldDirection?.scriptedEvents;
 const events=Array.isArray(raw)?raw:normalizeScriptedEvents(raw??normalizeFeatureSettings(features).worldDirection.scriptedEvents);
 return {events:history?history.events.length:null,facts:history?prehistoryUpdateRows(history).length:null,scripted:events.length};
}
