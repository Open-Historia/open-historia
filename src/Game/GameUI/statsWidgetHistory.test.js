import test from "node:test";
import assert from "node:assert/strict";
import {widgetHistoryPoints,widgetHistoryGeometry,widgetBoundedFraction,illustrativeWidgetPoints,widgetChartFrame,widgetChartDateTicks} from "./statsWidgetHistory.js";
const stat={key:"gdp",kind:"currency",nativeMetric:"gdp"};
test("native history never falls back to conflicting legacy values, excludes future rounds and leaves missing gaps",()=>{
 const rows=[{date:"2026-01-01",round:1,gdp:10},{date:"2026-02-01",gdp:100,customStats:{gdp:99}},{date:"2026-03-01",round:3,gdp:15},{date:"2026-03-01",round:4,gdp:30},{date:"2027-01-01",gdp:1000}];
 const points=widgetHistoryPoints(stat,rows,{date:"2026-03-01",round:3});
 assert.deepEqual(points.map(p=>p.value),[10,null,15]);
 const graph=widgetHistoryGeometry(points);assert.equal(graph.delta,5);assert.equal(graph.relative,50);assert.equal(graph.paths.length,2);assert.equal(graph.fills.length,0);
});
test("custom chart uses only its independent key and respects history range",()=>{
 const rows=[{date:"2020-01-01",gdp:50,customStats:{gdp:2}},{date:"2025-01-01",gdp:60,customStats:{gdp:0}},{date:"2026-01-01",gdp:70,customStats:{gdp:4}}];
 const points=widgetHistoryPoints({key:"gdp",kind:"currency"},rows,{range:"1y"});
 assert.deepEqual(points.map(p=>p.value),[0,4]);
 assert.equal(widgetHistoryGeometry(points).relative,null);
 assert.equal(widgetHistoryGeometry(points.slice(0,1)),null);
});
test("bar geometry handles negative readings, real day spacing, constant series and gauges",()=>{
 const p=widgetHistoryPoints({key:"inflation",kind:"percentage",nativeMetric:"inflation"},[{date:"2024-01-01",inflation:-2},{date:"2024-02-01",inflation:4},{date:"2025-01-01",inflation:4}]);
 const g=widgetHistoryGeometry(p,{bars:true});assert.equal(g.lo,-2);assert.equal(g.hi,4);
 assert.ok(g.rects.every(r=>r.h>=0&&r.x>=0&&r.x+r.w<=200));assert.ok(g.rects[1].x<50);
 assert.equal(widgetBoundedFraction({kind:"index"},67),.67);
 assert.equal(widgetBoundedFraction(stat,45),null);
 assert.equal(widgetBoundedFraction({minimum:-5,maximum:5},0),.5);
 assert.ok(illustrativeWidgetPoints(stat,45000000000,"1y").length>=2);
});

test("wide and narrow chart frames adapt without stretching text or losing date spacing",()=>{
 const wide=widgetChartFrame(870,118,true),narrow=widgetChartFrame(180,70,true);
 assert.equal(wide.plotWidth,804);assert.equal(wide.plotHeight,95);
 assert.equal(narrow.plotWidth,114);assert.equal(narrow.axes,true);
 assert.equal(widgetChartFrame(140,35,true).axes,false);
 assert.equal(widgetChartFrame(870,118,false).plotWidth,860);
 const long=widgetChartFrame(400,100,true,145);
 assert.equal(long.left,153);
 assert.equal(long.axes,true);
 assert.equal(widgetChartFrame(200,100,true,145).axes,false);
 const points=illustrativeWidgetPoints(stat,45e9);
 for(const width of [90,200,804]){
  const g=widgetHistoryGeometry(points,{bars:true,width,height:95});
  const bars=g.rects,centres=bars.map(r=>r.x+r.w/2);
  assert.ok(bars.every(r=>r.x>=-1e-8&&r.x+r.w<=width+1e-8&&r.w>0));
  assert.ok(bars.every((r,i)=>!i||r.x>bars[i-1].x+bars[i-1].w));
  assert.ok(Math.abs(centres[0]-(width-centres.at(-1)))<1e-8);
  for(let i=1;i<centres.length;i++){
   const expected=(points[i].day-points[i-1].day)/(points.at(-1).day-points[0].day)*(width-bars[0].w);
   assert.ok(Math.abs(centres[i]-centres[i-1]-expected)<1e-8);
  }
  const ticks=widgetChartDateTicks(g.dates,width);
  assert.equal(ticks[0].date,points[0].date);
  assert.equal(ticks.at(-1).date,points.at(-1).date);
 }
 const clustered=[{day:0,date:"a",value:-2},{day:1,date:"b",value:2},{day:1000,date:"c",value:5},{day:1001,date:"d",value:6}];
 const graph=widgetHistoryGeometry(clustered,{bars:true,width:804,height:95});
 assert.ok(graph.rects.every((r,i)=>!i||r.x>=graph.rects[i-1].x+graph.rects[i-1].w));
 assert.ok(graph.zero>0&&graph.zero<95);
});
