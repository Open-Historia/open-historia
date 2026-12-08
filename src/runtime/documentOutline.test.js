import test from "node:test";
import assert from "node:assert/strict";
import {documentOutline,documentSection,replaceDocumentSection,textareaOffset} from "./documentOutline.js";

test("recognizes explicitly marked, legacy and conservative plain-text headings without rewriting text",()=>{
 const source=["# World","Preamble.","## Politics","Details.","--- Rostra rules ---","Posts.","","Economy","=======","GDP.","","**Military policy**","Forces.","","[Diplomacy]","Relations.","","NATIONAL STATISTICS","","Numbers.","","Trade rules:","Trade.",""].join("\r\n");
 const headings=documentOutline(source);
 assert.deepEqual(headings.map(h=>h.title),["World","Politics","Rostra rules","Economy","Military policy","Diplomacy","NATIONAL STATISTICS","Trade rules"]);
 assert.deepEqual(headings.map(h=>h.kind),["markdown","markdown","delimited","setext","bold","bracket","uppercase","colon"]);
 assert.deepEqual(headings.map(h=>h.depth),[0,1,0,0,0,0,0,0]);
 assert.equal(headings[0].end,headings[2].start);
 assert.equal(headings[1].end,headings[2].start);
 for(const h of headings)assert.equal(source.slice(h.start,h.headerEnd),h.header);
 assert.equal(headings[3].header,"Economy\r\n=======\r\n");
});
test("numbered instructions, arbitrary sentences, variables, code and separators are not headings",()=>{
 const source=["1) Always act on the player's request.","2. Rule about economics","---","The model must obey:","Use the full sentence.","","THIS IS A FULL SENTENCE.","","GDP","", "\x60\x60\x60md","# Not a heading","--- Not a heading ---","\x60\x60\x60","    # Indented code","[https://example.com]","- **List item**", "${PLAYER_POLITY}","","---"].join("\n");
 assert.deepEqual(documentOutline(source),[]);
});
test("nested scopes include descendants and stop before the next sibling, with exact CRLF and Unicode offsets",()=>{
 const source="Lead \u{1f30d}\r\n# Politics\r\n\r\nOriginal.\r\n## Diplomacy\r\n\r\nTreaties.\r\n\r\n# Economy\r\nGDP.\r\n";
 const [parent,child,next]=documentOutline(source);
 assert.equal(parent.end,next.start);assert.equal(child.end,next.start);
 assert.equal(documentSection(source,parent).text,"Original.\r\n## Diplomacy\r\n\r\nTreaties.");
 assert.equal(documentSection(source,child).text,"Treaties.");
 assert.equal(replaceDocumentSection(source,child,"New treaties.\nMore."),source.replace("Treaties.","New treaties.\r\nMore."));
 assert.equal(textareaOffset(source,child.start),source.slice(0,child.start).replace(/\r\n/g,"\n").length);
 assert.equal(documentSection(source,{...child,header:"Wrong"}),null);
});
test("empty section insertion preserves the next heading and never concatenates headings to prose",()=>{
 const source="--- A rules ---\n--- B rules ---\nB";
 const [a]=documentOutline(source);
 assert.equal(replaceDocumentSection(source,a,"New A."),"--- A rules ---\nNew A.\n\n--- B rules ---\nB");
 const tail="# History";
 assert.equal(replaceDocumentSection(tail,documentOutline(tail)[0],"New history."),"# History\nNew history.");
});
