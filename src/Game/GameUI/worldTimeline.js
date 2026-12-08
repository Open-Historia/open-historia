/*! Read-only calendar projection for scenario timeline workspaces. */
import {compareGameDates,compareGameDatesNewestFirst,formatGameDateReadable,isGameDate} from "../../runtime/gameDates.js";
export function sortTimelineRows(rows,dateOf,descending=false){
 const compare=descending?compareGameDatesNewestFirst:compareGameDates;
 return [...rows].sort((a,b)=>compare(dateOf(a),dateOf(b)));
}
export function groupTimelineRows(rows,dateOf){
 const groups=[];
 for(const row of rows){
  const label=formatGameDateReadable(dateOf(row),"MMMM YYYY")||"No date";
  const last=groups.at(-1);
  if(last?.label===label)last.rows.push(row);
  else groups.push({label,rows:[row]});
 }
 return groups;
}
export function timelineDateRange(rows,dateOf){
 const dates=sortTimelineRows(rows,dateOf).map(dateOf).filter(isGameDate);
 return dates.length?[dates[0],dates.at(-1)]:[];
}
