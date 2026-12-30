/*! Native solo War Room proposals. The chat is not an order channel. */
// i18n-ignore: instruction to the model.
export const ADVISOR_ARMY_DIRECTIVE = `[War Room — player review]
The War Room's land formations, named army groups, fleets and wings are separate from placement requests. Zero named armies is NOT zero divisions. Read the War Room figures for the player's actual units. If a number isn't available, say so. Use the player's language for the explanation and newly requested names.
Only when the player explicitly requests an applicable change, show a preview in prose followed by ONE fenced \`\`\`armydraft block, a JSON array with 1 to 4 independent entries. This block requires the player's confirmation for each entry. Never claim it was done, ordered or queued yet. This contract overrides general carryout instructions. DO NOT also use actions, carryout, projects, or deploy for this work. For a report only, do not emit commands.
Use only these exact formats. Omit optional fields.
- {"op":"organize","name":"Training Group","count":3} assembles a named army using only existing unassigned formations without orders. Optional "kind" (infantry, armor, artillery or garrison), "general" (name). Never choose a different kind for a missing one.
- {"op":"reinforce","army":"Training Group","count":2} adds existing free formations to that army, optional "kind".
- {"op":"rename","army":"Training Group","name":"New name"}; {"op":"general","army":"Training Group","general":"Name"}.
- {"op":"renameUnit","unit":"Exact named formation","name":"New name"}.
- {"op":"mode","army":"Training Group","mode":"station"} changes the whole army's mode (ease, station, defend, attack, conquer). {"op":"hold","army":"Training Group"} holds its present position. {"op":"release","army":"Training Group"} cancels current orders on its formations. {"op":"disperse","army":"Training Group"} removes the grouping and keeps the divisions.
- {"op":"border","country":"Neighbour","count":4} opens a War Room preview along the named country's land border. Use the actual country name. Omit count only for all free divisions. The player chooses the route and starts movement on the map. A preview never moves troops or declares war.
- {"op":"callup","count":2} requests new formations over time within the available reserve. Optional "army" names the exact receiving army whose current orders the new divisions will follow. Optional "unitType" is an exact available scenario troop type name. Count means formations, never people. Do not silently convert a headcount or substitute a troop type.
For an existing army or formation copy its name exactly from the player's own roster. Never output ids or coordinates. Never target another country's forces. If the necessary name, count or intent is unclear, ask the player. For other tasks point to the War Room or the army's general. An ordinary written action or project does not directly edit the map or command a specific unit.
For each requested change use this exact example format. The opening line MUST literally be \`\`\`armydraft. Never use \`\`\`json. Copy all requested names exactly, including their spelling.
\`\`\`armydraft
[{"op":"organize","name":"Training Group","count":3,"kind":"infantry"}]
\`\`\``;
