/*! Read-only projection of the existing playable-country options. */
import { matchesCountrySearch, orderedCountryMatches } from "../../runtime/countrySearch.js";
export function selectedStartingPolity(options,value){
 const key=String(value??"").trim();
 if(!key)return null;
 const exact=options.find(option=>option.code===key);
 if(exact)return exact;
 const named=options.filter(option=>option.name===key);
 return named.length===1?named[0]:null;
}
export function filterStartingPolities(options,query){
 const terms=String(query??"").trim().toLowerCase().split(/\s+/u).filter(Boolean);
 if(terms.length===1)return orderedCountryMatches(options,terms[0]);
 return options.filter(option=>terms.every(term=>matchesCountrySearch(term,option.name,option.code)));
}
