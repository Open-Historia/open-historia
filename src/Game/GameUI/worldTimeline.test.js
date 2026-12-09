import test from "node:test";
import assert from "node:assert/strict";
import {groupTimelineRows,sortTimelineRows,timelineDateRange} from "./worldTimeline.js";
test("world timeline groups actual game dates, preserving source order and BCE chronology",()=>{
 const rows=[{date:"-0218-03-01",id:"a"},{date:"-0300-02-01",id:"b"},{date:"-0218-3-2",id:"c"},{date:"-0218-03-01",id:"d"},{date:"0001-01-01",id:"e"},{date:"",id:"f"},{date:"2026-02-31",id:"g"}];
 const byDate=r=>r.date;
 const sorted=sortTimelineRows(rows,byDate);
 assert.deepEqual(sorted.map(r=>r.id),["b","a","d","c","e","f","g"]);
 assert.deepEqual(groupTimelineRows(sorted,byDate).map(g=>[g.label,g.rows.map(r=>r.id)]),[["February 300 BC",["b"]],["March 218 BC",["a","d","c"]],["January 1",["e"]],["No date",["f","g"]]]);
 assert.deepEqual(timelineDateRange(rows,byDate),["-0300-02-01","0001-01-01"]);
 assert.deepEqual(sortTimelineRows(rows,byDate,true).slice(0,5).map(r=>r.id),["e","c","a","d","b"]);
 assert.equal(rows[0].id,"a");
});
