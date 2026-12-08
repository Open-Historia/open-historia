/*! Legacy entry point: use the same staged assessment studio. */
import React from "react";
export default function ScenarioMilitaryPanel({onOpenAdvanced}){
 return <section data-oh-scenario-military="" className="oh-ad-card">
  <h2>Countries' military figures</h2>
  <p>Assess military capabilities in the Advanced Scenario Designer. Review generated figures before applying them to the scenario.</p>
  <button type="button" onClick={onOpenAdvanced} disabled={!onOpenAdvanced}>Open Advanced Designer</button>
 </section>;
}
