/*! Derived document outline. Offsets refer to the unchanged UTF-16 source. */
const candidate=s=>s.length>0&&s.length<=120&&/\p{L}/u.test(s)&&!/^(?:[-+*]\s|\d+[.)]\s|>\s|\t)/.test(s);
const plainTitle=s=>candidate(s)&&!/[.!?;]$/.test(s)&&s.split(/\s+/).length<=12;
const clean=s=>s.trim();
export function documentOutline(source){
 const text=String(source??"");
 const lines=[...text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)].filter(m=>m[0].length).map(m=>({start:m.index,end:m.index+m[0].length,content:m[0].replace(/[\r\n]+$/,"")}));
 const found=[];
 let fence=null;
 for(let i=0;i<lines.length;i++){
  const line=lines[i],s=clean(line.content),prev=lines[i-1]?.content.trim()??"",next=lines[i+1]?.content.trim()??"";
  const fenceMatch=s.match(/^(\x60{3,}|~{3,})/);
  if(fenceMatch){
   const marker=fenceMatch[1];
   if(!fence)fence=marker;
   else if(marker[0]===fence[0]&&marker.length>=fence.length&&s===marker)fence=null;
   continue;
  }
  if(fence||!s||/^\s{4}|\t/.test(line.content))continue;
  let title="",level=1,kind="",headerEnd=line.end,m;
  if((m=s.match(/^(#{1,6})\s+(.+?)\s*$/))&&candidate(clean(m[2]))){
   title=clean(m[2].replace(/\s+#+$/,""));level=m[1].length;kind="markdown";
  }else if((m=s.match(/^(-{3,}|={3,}|\*{3,})\s*(.+?)\s*\1$/))&&candidate(clean(m[2]))){
   title=clean(m[2]);kind="delimited";
  }else if((m=s.match(/^\*\*(.+?)\*\*$/))&&plainTitle(clean(m[1]))){
   title=clean(m[1]);kind="bold";
  }else if((m=s.match(/^\[([^[]+?)\]$/))&&plainTitle(clean(m[1]))&&!m[1].includes("]")&&!/^(?:https?:|www\.)/i.test(m[1])){
   title=clean(m[1]);kind="bracket";
  }else if(plainTitle(s)&&!prev&&/^(?:={3,}|-{3,})$/.test(next)){
   title=s;level=next[0]==="="?1:2;kind="setext";headerEnd=lines[++i].end;
  }else if(!prev&&(!next||/^(?:\d+[.)]|[-*+])\s/.test(next))&&plainTitle(s)&&s===s.toUpperCase()&&s!==s.toLowerCase()&&s.split(/\s+/).length>=2&&!/[,:]/.test(s)){
   title=s;kind="uppercase";
  }else if(!prev&&s.endsWith(":")&&plainTitle(s.slice(0,-1))&&/^\p{Lu}/u.test(s)&&!/\b(?:is|are|must|should|will|can|may|shall|do|does|has|have)\b/i.test(s)){
   title=s.slice(0,-1);kind="colon";
  }
  if(kind)found.push({start:line.start,headerEnd,title,level,kind,header:text.slice(line.start,headerEnd)});
 }
 // A parent's scope contains subordinate headings; a sibling/ancestor closes it.
 const stack=[];
 for(const h of found){
  while(stack.length&&stack.at(-1).level>=h.level)stack.pop().end=h.start;
  h.depth=stack.length;
  h.end=text.length;stack.push(h);
 }
 return found;
}
export function documentSection(source,selection){
 if(typeof source!=="string"||!selection)return null;
 const h=documentOutline(source).find(x=>x.start===selection.start&&x.header===selection.header);
 if(!h)return null;
 const body=source.slice(h.headerEnd,h.end);
 const leading=body.match(/^\s*/u)[0].length;
 const trailing=body.trim()?body.match(/\s*$/u)[0].length:0;
 const start=h.headerEnd+leading,end=h.end-trailing;
 return {...h,bodyStart:start,bodyEnd:end,text:source.slice(start,end)};
}
export function replaceDocumentSection(source,selection,proposal){
 const range=documentSection(source,selection);
 if(!range||typeof proposal!=="string"||!proposal.trim())throw new Error("The selected section changed. Choose it again.");
 const newline=source.includes("\r\n")?"\r\n":source.includes("\r")&&!source.includes("\n")?"\r":"\n";
 const replacement=proposal.trim().replace(/\r\n?|\n/g,newline);
 // Leave headers, neighbouring sections and existing boundary whitespace intact.
 // Empty sections still need a line boundary between the new body and headings.
 const before=source.slice(0,range.bodyStart),after=source.slice(range.bodyEnd);
 const prefix=range.text||!before||/[\r\n]$/.test(before)?"":newline;
 const suffix=range.text||!after||/^[\r\n]/.test(after)?"":newline+newline;
 return before+prefix+replacement+suffix+after;
}
export const textareaOffset=(source,offset)=>source.slice(0,offset).replace(/\r\n?/g,"\n").length;
