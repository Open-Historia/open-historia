/*! Shared top-level workspace navigation. */
import React from "react";
import "./advancedScenarioDesigner.css";
export default function DesignerModeBar({children,actions,className=""}){
 return <div className={"oh-ad-modebar "+className}>
   <div className="oh-ad-tabs oh-ad-workspace-tabs" aria-label="Workspace sections">{children}</div>
   {actions}
 </div>;
}
