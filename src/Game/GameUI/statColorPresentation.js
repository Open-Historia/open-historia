/*! Read-only current statistic formatting; history uses existing source ownership. */
import { statColorBandColor } from "../../runtime/statIndexDefinitions.js";
import { gameDateDayNumber } from "../../runtime/gameDates.js";
import { widgetHistoryPoints, illustrativeWidgetPoints } from "./statsWidgetHistory.js";
export function conditionalStatColor(stat,value,{history=[],historyScope={},illustrative=false}={}){
 if(!stat?.colorBands||typeof value!=="number"||!Number.isFinite(value))return undefined;
 if(stat.colorBands.mode==="value")return statColorBandColor(stat,value);
 let previous;
 if(illustrative)previous=illustrativeWidgetPoints(stat,value).at(-2)?.value;
 else {
  const day=gameDateDayNumber(historyScope.date);
  if(!Number.isFinite(day))return undefined;
  // Same-day revisions are not elapsed change. Do not bridge a missing
  // prior sample, reveal future history, or compare a legacy native copy.
  previous=widgetHistoryPoints(stat,history,{...historyScope,range:"all"}).filter(p=>p.day<day).at(-1)?.value;
 }
 return statColorBandColor(stat,value,previous);
}
