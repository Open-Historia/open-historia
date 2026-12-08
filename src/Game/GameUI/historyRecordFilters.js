/*! Read-only filtering of projected starting-history records. */
export function filterHistoryRecords(records,kind="all",query=""){
  const terms=String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  return records.filter(record=>{
    if(kind!=="all"&&record.kind!==kind)return false;
    const text=[record.title,...record.names,record.detail].join(" ").toLowerCase();
    return terms.every(term=>text.includes(term));
  });
}
