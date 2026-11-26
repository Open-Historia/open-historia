import test from "node:test";
import assert from "node:assert/strict";
import { DESIGNER_WORKSPACES, designerNavigationAllowed } from "./designerWorkspaces.js";

test("the approved seven workspaces are distinct and have explicit temporary legacy routes",()=>{
  assert.deepEqual(DESIGNER_WORKSPACES.map(row=>row.key),["scenario","world","politics","military","stats","simulation","prompts"]);
  assert.deepEqual(DESIGNER_WORKSPACES.filter(row=>row.legacy).map(row=>[row.key,row.legacy]),[["politics","politics"],["military","features"],["simulation","features"],["prompts","prompts"]]);
  assert.equal(new Set(DESIGNER_WORKSPACES.map(row=>row.key)).size,7);
});
test("navigation is unavailable while a save or authoring operation is running",()=>{
  for(const busy of [false,true])for(const operation of [false,true])
    assert.equal(designerNavigationAllowed(busy,operation),!busy&&!operation);
});
