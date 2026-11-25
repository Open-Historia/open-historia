import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
const src=fileURLToPath(new URL("../",import.meta.url));
const read=p=>readFileSync(path.join(src,p),"utf8");
test("first-party JSX uses the shared color picker rather than OS color inputs",()=>{
  const legacy=[];
  function scan(dir){
    for(const entry of readdirSync(dir,{withFileTypes:true})){
      const p=path.join(dir,entry.name);
      if(entry.isDirectory()&&entry.name!=="generated")scan(p);
      else if(entry.isFile()&&/\.(jsx|tsx)$/.test(entry.name)){
        const s=readFileSync(p,"utf8");
        if(/<input\b(?:(?!<input\b|\/>)[\s\S])*?\btype\s*=\s*(?:["']color["']|\{\s*["']color["']\s*\})/.test(s))legacy.push(path.relative(src,p));
      }
    }
  }
  scan(src);assert.deepEqual(legacy,[]);
  for(const p of ["Editor/fields.jsx","Editor/GroupsPanel.jsx","Editor/WarMapPanel.jsx","Game/GameUI/AdvancedScenarioDesigner.jsx","Game/GameUI/AdvancedStatsCanvas.jsx","Game/GameUI/AdvancedStatsWorkspace.jsx","Game/GameUI/cheats.jsx","Game/GameUI/FactionCreator.jsx","Game/GameUI/libraryBar.jsx","Game/GameUI/ScriptedImpactsEditor.jsx","Game/GameUI/StatsSheetEditor.jsx","Game/GameUI/UiThemeSettings.jsx"]){
    assert.match(read(p),/<ColorPicker\b/,p);
  }
  assert.match(read("Editor/fields.jsx"),/onChange\(hexToRgb\(nextColor\)\)/);
});
