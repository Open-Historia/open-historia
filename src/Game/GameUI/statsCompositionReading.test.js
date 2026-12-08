import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createRequire} from "node:module";
import * as definitions from "../../runtime/statIndexDefinitions.js";
import * as formatting from "./customStatFormatting.js";
const require=createRequire(import.meta.url);
const {transformSync}=require("esbuild");
const {renderToStaticMarkup}=require("react-dom/server");
const {createElement}=require("react");
const module={exports:{}};
const {code}=transformSync(fs.readFileSync(new URL("./StatsCompositionReading.jsx",import.meta.url),"utf8"),{loader:"jsx",format:"cjs"});
new Function("require","module","exports",code)(id=>id==="../../runtime/statIndexDefinitions.js"?definitions:id==="./customStatFormatting.js"?formatting:id==="../../runtime/translator.js"?{uiString:x=>x}:require(id),module,module.exports);
const Reading=module.exports.default;
test("composition presentation hides exactly zero Other in every appearance, preserving canonical distribution",()=>{
 const dynamic={key:"ethnicity",label:"Ethnicity",kind:"composition",composition:{mode:"dynamic",maxCategories:4}};
 const value={kind:"composition",mode:"dynamic",shares:{Majority:10000,Other:0}};
 const before=structuredClone(value);
 for(const appearance of ["pie","donut","stacked","table"]){
  const show=(stat,value)=>renderToStaticMarkup(createElement(Reading,{stat,value,appearance}));
  const html=show(dynamic,value);
  assert.doesNotMatch(html,/>Other</);
  assert.match(html,/>Majority</);
  assert.match(show(dynamic,{...value,shares:{Majority:9999,Other:1}}),/>Other</);
  const fixed={...dynamic,composition:{categories:[{key:"a",label:"Majority",color:"#123456"},{key:"residual",label:"Other",color:"#234567"},{key:"named",label:"Named",color:"#345678"}]}};
  const fixedHtml=show(fixed,{kind:"composition",shares:{a:10000,residual:0,named:0}});
  assert.doesNotMatch(fixedHtml,/>Other</);
  assert.match(fixedHtml,/>Named</);
 }
 assert.deepEqual(value,before);
 assert.equal(definitions.readCompositionValue(value,dynamic.composition).shares.Other,0);
});
