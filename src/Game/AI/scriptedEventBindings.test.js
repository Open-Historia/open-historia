import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { validateScriptedEventBindings, scriptedEventFor, SCRIPTED_EVENT } from "./worldDirection.js";
import { ensureScriptedEventsWithImpacts } from "./scriptedEventImpacts.js";
import { withScriptedBeat, getGameplayTool, foldJumpTool, normalizeGameplayPayload } from "./gameplaySchemas.js";
import { toGeminiSchema } from "./geminiSchema.js";
import { fitSkipRiders, FOLDED_SKIP_SCHEMA_BUDGET } from "./foldedSkip.js";

// Jan 1-31, 2026 live campaign: extracted authored beats and actual generated
// events from the saved timeline after removing exact authored fallback cards.
// Binding decisions in this fixture were manually reviewed, not inferred by prose.
const fixture = {
  "beats": [
    {
      "id": "scripted-1j863f9",
      "date": "2026-01-02",
      "title": "On the 3rd of January, the Republic of Yemen publicly condemns the declaration made by the Southern Transitional Council and launches an inv",
      "text": "On the 3rd of January, the Republic of Yemen publicly condemns the declaration made by the Southern Transitional Council and launches an invasion, with Saudi military support to finally crush the Southern Transitional Council.",
      "textMode": "generated",
      "parentText": "The Southern Transitional Council announces a two-year transitional period followed by an independence referendum.",
      "selectedOutcomeId": "outcome-muo97e8g-rpk6"
    },
    {
      "id": "scripted-mv3r1e8j-xvkdem",
      "date": "2026-01-03",
      "title": "Nicolás Maduro is kidnapped and captured by the United States military in Operation Absolute Resolve",
      "text": "Nicolás Maduro is kidnapped and captured by the United States military in Operation Absolute Resolve. Delcy Rodriguez takes the helm as the president of Venezuela.",
      "textMode": "generated",
      "parentText": "United States intervenes in Venezuela to quickly capture Nicolás Maduro on 3rd of January.",
      "selectedOutcomeId": "outcome-mv3r8fz4-gf6z",
      "outcomes": [
        {
          "id": "outcome-mv3r8fz4-gf6z",
          "impacts": {
            "polityChanges": [
              {
                "operation": "update",
                "code": "Bolivarian Republic of Venezuela",
                "stats": {
                  "leader": "Delcy Rodriguez"
                }
              }
            ]
          }
        }
      ]
    },
    {
      "id": "scripted-166gv96",
      "date": "2026-01-07",
      "title": "Short-term unrest fires up and long term resentment in the United States of America grows against Trump's administration as the inexplicable",
      "text": "Short-term unrest fires up in the United States of America grows against Trump's administration as the inexplicable act of the murder of Renee Good by an ICE officer occurs. [Additional notes: Events relating to the unrest should only last from 1 to 5 months and not escalate into anything extremely major]",
      "textMode": "generated"
    },
    {
      "id": "scripted-mv3rfhcb-ng5ser",
      "date": "2026-01-08",
      "title": "A slow process of minimal democratisation, economic liberalisation and releasing mass amounts of political prisoners under Delcy Rodriguez b",
      "text": "A slow process of minimal democratisation, economic liberalisation and releasing mass amounts of political prisoners under Delcy Rodriguez begins. As a result, ties between United States of America and Venezuela are increasingly normalised to the point America begins buying Venezuelan Oil, lifting sanctions against Venezuela and investing fully into the Venezuelan economy. Venezuela essentially is gaining tons of economic investment at the price of co-operating with America and giving some broad political overtures. [Additional notes: Bolivarian Republic of Venezuela becomes a client state of the United States of America]",
      "textMode": "generated"
    },
    {
      "id": "scripted-mvb8hc8x-d7h98q",
      "date": "2026-01-09",
      "title": "Although the protest at the Rasht bazaar was crack down on using water cannons and police batons, several concessions are made",
      "text": "Although the protest at the Rasht bazaar was crack down on using water cannons and police batons, several concessions are made. The head of government of Iran makes promises to lift the internet blackout, to invest further into the economy and to lift restrictions and historic oppressions of the ethnic minorities of Iran. [Additional notes: Protests in Iran die down but continue on a small-scale, they will erupt on a large (if not larger) scale if the promised reforms are not delivered].",
      "textMode": "generated",
      "parentText": "Nation-wide anti-government protests in the Islamic Republic of Iran reach their peak.",
      "selectedOutcomeId": "outcome-mvb8ipnd-whjr"
    },
    {
      "id": "scripted-mwfdrgf3-nvisqb",
      "date": "2026-01-09",
      "title": "Republic of Yemen defeats the Southern Transitional Council swiftly, annexing all of their territory in the process",
      "text": "Republic of Yemen defeats the Southern Transitional Council swiftly, annexing all of their territory in the process",
      "textMode": "generated",
      "impacts": {
        "regionTransfers": [
          {
            "regionId": "country: Southern Transitional Council",
            "regionName": "Southern Transitional Council",
            "fromCode": "Southern Transitional Council",
            "toCode": "Republic of Yemen",
            "wholeCountry": true
          }
        ],
        "polityChanges": [
          {
            "operation": "dissolve",
            "code": "Southern Transitional Council"
          }
        ]
      }
    },
    {
      "id": "scripted-1hnwyac",
      "date": "2026-01-13",
      "title": "North-eastern Syria offensive against Democratic Autonomous Administration of North and East Syria begins",
      "text": "North-eastern Syrian offensive against Democratic Autonomous Administration of North and East Syria begin.",
      "textMode": "generated"
    },
    {
      "id": "scripted-mwf8lfwa-j2vot2",
      "date": "2026-01-22",
      "title": "Board of Peace signs its charter with President Trump hosting the founding ceremony with 19 other countries",
      "text": "Board of Peace (BoP) signs its charter with President Donald Trump hosting the founding ceremony with 19 other countries. Although its immediate intention is to oversee the processes of  the Gaza peace plan, Trump's invitations to many other countries is seen as an attempt by NATO and EU members as a underhanded jab at creating a new global alliance that could replace NATO. However BoP's creation is met with tepid enthusiasm and is more mocked and criticised rather than being seen as an actual legitimate attempt at shaking up the international order. [Additional notes: Create the 'Board of Peace' institution. United States of America, Republic of Albania, Argentine Republic, Republic of Armenia, Republic of Azerbaijan, Kingdom of Bahrain, Republic of Bulgaria, Kingdom of Cambodia, Arab Republic of Egypt, Republic of El Salvador, Hungary, Republic of Indonesia, State of Israel, Hashemite Kingdom of Jordan, Republic of Kazakhstan, Republic of Kosovo, State of Kuwait, Mongolia, Kingdom of Morocco, Islamic Republic of Pakistan, Republic of Paraguay, State of Qatar, Kingdom of Saudi Arabia, Republic of Türkiye, United Arab Emirates, Republic of Uzbekistan and Socialist Republic of Viet Nam are all members of the 'Board of Peace']",
      "textMode": "generated"
    },
    {
      "id": "scripted-14c8zhx",
      "date": "2026-01-26",
      "title": "Republic of the Sudan liberates the Dilling region from Government of Peace and Unity, giving some military momentum to the Republic of the",
      "text": "Republic of the Sudan liberates the Dilling region from Government of Peace and Unity, giving some military momentum to the Republic of the Sudan as they begin renewed offensives against the Government of Peace and Unity. [Additional notes: Republic of the Sudan begins to attack the Government of Peace and Unity while the Government of Peace and Unity tries to hold the front]",
      "textMode": "generated",
      "parentText": "The two-year Dilling siege is broken.",
      "selectedOutcomeId": "outcome-muoa0xb7-rcz3",
      "outcomes": [
        {
          "id": "outcome-muoa0xb7-rcz3",
          "impacts": {
            "regionTransfers": [
              {
                "regionId": "reg_mubdhcrp5xw",
                "regionName": "Dilling",
                "toCode": "Republic of the Sudan"
              }
            ]
          }
        }
      ]
    },
    {
      "id": "scripted-muy2kdvl-3bqo9v",
      "date": "2026-01-30",
      "title": "The Syrian Arab Republic conquers all the regions held by Democratic Autonomous Administration of North and East Syria BESIDES Al-Hasaka and",
      "text": "Peace is achieved. The Syrian Arab Republic conquers all the regions held by Democratic Autonomous Administration of North and East Syria BESIDES Al-Hasaka and Kobani within 17 days of combat operations. A peace agreement on the 30th of January is signed that affirms all the Syrian gains made and the Democratic Autonomous Administration of North and East Syria agrees to join Syria fully in the near future. [Additional notes: Make the Democratic Autonomous Administration of North and East Syria becomes a puppet state of the Syrian Arab Republic]",
      "textMode": "generated",
      "parentText": "The current state (or conclusion) of the North-Eastern Syrian offensives into Democratic Autonomous Administration of North and East Syria",
      "selectedOutcomeId": "outcome-muy2mams-uqny",
      "outcomes": [
        {
          "id": "outcome-muy2mams-uqny",
          "impacts": {
            "regionTransfers": [
              {
                "regionId": "2452",
                "regionName": "Al-Arishah",
                "toCode": "Syrian Arab Republic"
              },
              {
                "regionId": "reg_mubfxgtp3y9",
                "regionName": "Deir ez-Zor",
                "toCode": "Syrian Arab Republic"
              },
              {
                "regionId": "reg_mubfyu6e3ya",
                "regionName": "Ar-Raqqa",
                "toCode": "Syrian Arab Republic"
              },
              {
                "regionId": "reg_mubg0j1w3yc",
                "regionName": "Sarrin",
                "toCode": "Syrian Arab Republic"
              },
              {
                "regionId": "reg_mubfzxpn3yb",
                "regionName": "Maskanah",
                "toCode": "Syrian Arab Republic"
              },
              {
                "regionId": "4676",
                "regionName": "Ain Isa",
                "toCode": "Syrian Arab Republic"
              },
              {
                "regionId": "4677",
                "regionName": "Suluk",
                "toCode": "Syrian Arab Republic"
              }
            ],
            "regionClaims": [
              {
                "regionId": "reg_mubg2i1j3ye",
                "regionName": "Kobani",
                "claimantCode": "Syrian Arab Republic"
              },
              {
                "regionId": "reg_mubfwko63y8",
                "regionName": "Al-Hasaka",
                "claimantCode": "Syrian Arab Republic"
              }
            ]
          }
        }
      ]
    }
  ],
  "events": [
    {
      "id": "event-ai-r0002-20260102-001",
      "date": "2026-01-02",
      "title": "Southern Transitional Council Declares Path to Independence",
      "description": "In a move that shattered the fragile stability of the south, the Southern Transitional Council announced a two-year transitional roadmap leading to a formal independence referendum. The declaration, broadcast from Aden, claimed that the central government in Sana'a had failed to provide security or economic viability for the southern provinces, asserting that the only path to peace was a sovereign southern state."
    },
    {
      "id": "event-ai-r0002-20260103-003",
      "date": "2026-01-03",
      "title": "Yemen Launches Invasion to Crush Southern Secessionists",
      "description": "Reacting with immediate fury to the STC's declaration, the Republic of Yemen publicly condemned the move as high treason. Within hours, Yemeni government forces, bolstered by significant Saudi Arabian military support and air cover, launched a sweeping invasion of the south. The offensive aimed not only to seize the administrative centres of the STC but to completely dismantle the secessionist infrastructure before the transitional roadmap could gain international traction."
    },
    {
      "id": "event-ai-r0002-20260103-004",
      "date": "2026-01-03",
      "title": "Operation Absolute Resolve: Maduro Captured by US Special Forces",
      "description": "In a stunning midnight raid, United States special operations forces penetrated the presidential palace in Caracas, capturing Nicolás Maduro in a high-risk kidnapping operation designated 'Absolute Resolve'. The operation, coordinated by the CIA and JSOC, took the Venezuelan military by surprise, removing the long-time leader from power in a matter of minutes. Delcy Rodriguez was immediately installed as the head of government to ensure a smooth transition under American supervision."
    },
    {
      "id": "event-ai-r0002-20260105-006",
      "date": "2026-01-05",
      "title": "Latvia Fortifies Eastern Border Amid Global Volatility",
      "description": "Alarmed by the aggressive unilateralism displayed by the United States and the continuing volatility of the Russo-Ukrainian war, the government of the Republic of Latvia ordered a rapid reinforcement of its eastern border. Prime Minister Evika Siliņa announced a series of emergency funding measures to expedite the construction of defensive barriers and the deployment of additional surveillance drones, citing the need for 'absolute deterrence' against Russian hybrid threats during a period of global instability."
    },
    {
      "id": "event-ai-r0002-20260107-007",
      "date": "2026-01-07",
      "title": "Outrage in USA Following Murder of Renee Good by ICE Agent",
      "description": "Tensions erupted across several American cities following the killing of Renee Good, an unarmed civilian, by an Immigration and Customs Enforcement (ICE) officer. The incident, captured on a viral mobile phone video, sparked immediate protests against the Trump administration's hardline immigration policies. Demonstrators accused the government of fostering a culture of impunity within federal law enforcement, leading to clashes with police in Washington D.C. and New York."
    },
    {
      "id": "event-ai-r0002-20260108-009",
      "date": "2026-01-08",
      "title": "Venezuela Embraces American Alignment Under Rodriguez",
      "description": "President Delcy Rodriguez initiated a sweeping policy shift, announcing a process of minimal democratisation and the release of thousands of political prisoners. In exchange for this opening, the United States began a comprehensive programme of economic investment, lifting long-standing sanctions and resuming the purchase of Venezuelan oil. This transition effectively turned Venezuela into a client state of Washington, trading political autonomy for a rapid infusion of American capital and legitimacy."
    },
    {
      "id": "event-ai-r0002-20260109-011",
      "date": "2026-01-09",
      "title": "Iranian Government Makes Concessions as Protests Peak",
      "description": "After weeks of escalating unrest, the Islamic Republic of Iran faced a critical juncture as massive protests converged on the Rasht bazaar. While security forces used water cannons and batons to disperse the crowds, the government issued a series of urgent concessions to prevent a total collapse of order. The head of government promised to lift the internet blackout, invest in a failing economy, and ease restrictions on ethnic minorities, which succeeded in cooling the immediate intensity of the streets."
    },
    {
      "id": "event-ai-r0002-20260109-012",
      "date": "2026-01-09",
      "title": "Republic of Yemen Annexes Southern Territories",
      "description": "Following a lightning campaign of air strikes and ground assaults, the Republic of Yemen declared the total defeat of the Southern Transitional Council. The government forces entered Aden and other key southern hubs with minimal resistance, effectively erasing the STC as a political and military entity. The central government immediately moved to annex all territories previously held by the secessionists, restoring full sovereign control over the southern coast."
    },
    {
      "id": "event-ai-r0002-20260111-015",
      "date": "2026-01-11",
      "title": "Political Friction in Riga Over Energy Transition Costs",
      "description": "The government of New Unity faced a fierce backlash in the Saeima as the true costs of the accelerated energy transition became public. Opposition parties accused Prime Minister Siliņa of endangering the economy by pushing for expensive alternatives while inflation remained a concern for the working class. Protests broke out in central Riga, with citizens demanding that the government prioritise living standards over aggressive green targets during a time of war in Europe."
    },
    {
      "id": "event-ai-r0002-20260113-016",
      "date": "2026-01-13",
      "title": "Syrian Arab Republic Launches North-Eastern Offensive",
      "description": "The Syrian Arab Republic officially declared war on the Democratic Autonomous Administration of North and East Syria (DAANE), launching a massive combined-arms offensive to reclaim the north-east. Syrian forces moved swiftly from their strongholds, targeting the administrative centres of the autonomous region. The offensive was framed as a mission to restore national sovereignty and end the 'illegal' foreign-backed administration of the region."
    },
    {
      "id": "event-ai-r0002-20260114-018",
      "date": "2026-01-14",
      "title": "Latvia Receives Advanced Defensive Hardware from West",
      "description": "In a gesture of continued support, several NATO partners delivered a shipment of advanced anti-drone systems and electronic warfare equipment to the Republic of Latvia. The delivery, arriving at Riga port, is intended to bolster Latvia's ability to counter Russian hybrid attacks. The arrival of the hardware was welcomed by the Latvian Ministry of Defence as a crucial step in maintaining the integrity of the Baltic flank."
    },
    {
      "id": "event-ai-r0002-20260116-019",
      "date": "2026-01-16",
      "title": "Russian Cyber-Attack Targets Latvian Power Grid",
      "description": "A sophisticated cyber-attack, traced by intelligence services to Russian-affiliated hacking groups, targeted the Republic of Latvia's electrical distribution network. While the blackout was limited to several municipalities in eastern Latvia and lasted only a few hours, the event was interpreted as a 'warning shot' from Moscow. The Latvian government condemned the act as a violation of sovereignty and called for a coordinated response from its Baltic neighbours."
    },
    {
      "id": "event-ai-r0002-20260118-020",
      "date": "2026-01-18",
      "title": "Spat at the Border: Latvia and Russia Trade Accusations",
      "description": "Tensions flared at the border between Latvia and Russia after a Latvian patrol reported Russian drones violating its airspace multiple times in a single day. Riga issued a formal diplomatic protest, accusing Moscow of deliberate provocation. The Russian Foreign Ministry dismissed the claims as 'hysteria', claiming the drones were conducting routine exercises within their own territory, further straining the already hostile bilateral relations."
    },
    {
      "id": "event-ai-r0002-20260120-021",
      "date": "2026-01-20",
      "title": "Latvia Pleads for Security Guarantees at NATO Consultations",
      "description": "During a series of closed-door consultations, Latvian representatives voiced deep anxiety over the 'Transatlantic Drift' and President Trump's erratic rhetoric regarding NATO. Riga urged the alliance to formalise concrete, non-negotiable security guarantees for the Baltic states, fearing that a transactional approach to security would embolden Russia to test the alliance's resolve in Eastern Europe."
    },
    {
      "id": "event-ai-r0002-20260122-022",
      "date": "2026-01-22",
      "title": "President Trump Founds the 'Board of Peace'",
      "description": "In a lavish ceremony in Washington, President Donald Trump hosted the founding of the 'Board of Peace' (BoP), a new international organisation consisting of 26 nations. While ostensibly created to oversee the Gaza peace plan and humanitarian reconstruction, the BoP's broad membership—including diverse powers from Central Asia and the Middle East—was viewed by European critics as a calculated attempt by Trump to build a parallel global alliance to circumvent NATO and the EU."
    },
    {
      "id": "event-ai-r0002-20260125-024",
      "date": "2026-01-25",
      "title": "Latvian Government Debates the Legitimacy of the Board of Peace",
      "description": "The creation of the 'Board of Peace' triggered a heated debate within the Latvian cabinet. While some officials suggested that engaging with the BoP might be necessary to maintain a relationship with the Trump administration, others warned that the organisation was a 'diplomatic facade' designed to weaken the collective security of the West. Prime Minister Siliņa maintained a cautious public stance, stating that Latvia remains committed to NATO while observing the new organisation's actual impact."
    },
    {
      "id": "event-ai-r0002-20260126-025",
      "date": "2026-01-26",
      "title": "Sudan Liberates Dilling from Pro-Government Forces",
      "description": "After a prolonged and brutal siege, the Republic of the Sudan's army successfully broke through the defences of Dilling, liberating the region from the Government of Peace and Unity. The victory provided a significant psychological and tactical boost to the central government's forces, allowing them to secure key supply lines and launch a series of renewed offensives against their rivals in the south."
    },
    {
      "id": "event-ai-r0002-20260130-027",
      "date": "2026-01-30",
      "title": "Syrian Arab Republic Reclaims North-East, DAANE Yields",
      "description": "The Syrian offensive concluded with a decisive victory for Damascus. Within 17 days, the Syrian Arab Republic captured almost all the territories held by the Democratic Autonomous Administration of North and East Syria, with the exception of Al-Hasaka and Kobani. On 30 January, a peace agreement was signed in which the DAANE agreed to integrate fully into the Syrian state in the near future, effectively ending the autonomous project in the north-east."
    },
    {
      "id": "event-ai-r0002-20260131-029",
      "date": "2026-01-31",
      "title": "Latvia Reports Modest Progress in Energy Diversification",
      "description": "As January concluded, the Latvian government released a monthly progress report on its energy independence goals. While the transition remains costly and politically divisive, the report indicated a slight increase in the share of domestic renewables and a further reduction in reliance on Russian gas imports. The administration framed these results as a victory for national security, despite the ongoing economic strain on the population."
    }
  ],
  "bindingBySuffix": {
    "003": "scripted-1j863f9",
    "004": "scripted-mv3r1e8j-xvkdem",
    "007": "scripted-166gv96",
    "009": "scripted-mv3rfhcb-ng5ser",
    "011": "scripted-mvb8hc8x-d7h98q",
    "012": "scripted-mwfdrgf3-nvisqb",
    "016": "scripted-1hnwyac",
    "022": "scripted-mwf8lfwa-j2vot2",
    "025": "scripted-14c8zhx",
    "027": "scripted-muy2kdvl-3bqo9v"
  }
};
const bound = () => fixture.events.map(e=>({...e,impacts:{},scriptedBeat:fixture.bindingBySuffix[e.id.split("-").at(-1)] || ""}));

test("N040: live turn with missing IDs must be rejected, not expanded to 29 cards",()=>{
  const events=fixture.events.map(e=>({...e,impacts:{}}));
  const before=structuredClone(events);
  assert.match(validateScriptedEventBindings(events,fixture.beats),/Missing scriptedBeat bindings/);
  for (const beat of fixture.beats) assert.ok(validateScriptedEventBindings(events,fixture.beats).includes(beat.id));
  assert.deepEqual(events,before);
  assert.equal(ensureScriptedEventsWithImpacts(events,fixture.beats).events.length,29,"previous fallback behavior reproduces the duplicate count");
});

test("all ten explicit bindings keep all 19 generated events and attach authored effects once",()=>{
  const events=bound();
  assert.equal(validateScriptedEventBindings(events,fixture.beats),"");
  const result=ensureScriptedEventsWithImpacts(events,fixture.beats);
  assert.equal(result.events.length,19);
  assert.equal(result.written.length,10);
  assert.equal(result.inserted.length,0);
  assert.deepEqual(result.events.map(e=>e.id),events.map(e=>e.id));
  assert.equal(result.events.filter(e=>e[SCRIPTED_EVENT]).length,10);
  assert.equal(result.events[0].title,"Southern Transitional Council Declares Path to Independence","distinct parent event retained");
  const maduro=result.events.find(e=>e.scriptedBeat==="scripted-mv3r1e8j-xvkdem");
  assert.equal(maduro.impacts.polityChanges.length,1);
  assert.equal(maduro.impacts.polityChanges[0].stats.leader,"Delcy Rodriguez");
});

test("duplicate, missing, out-of-horizon and skipped claims fail independently of wording",()=>{
  const events=bound();
  const first=events.find(e=>e.scriptedBeat);
  assert.match(validateScriptedEventBindings([...events,{...first,title:"Different headline"}],fixture.beats),/More than one/);
  assert.match(validateScriptedEventBindings(events,fixture.beats.slice(1)),/not eligible/);
  assert.match(validateScriptedEventBindings(events,[]),/not eligible/);
  assert.equal(validateScriptedEventBindings([{scriptedBeat:""}],[]),"");
  assert.match(validateScriptedEventBindings(events.filter(e=>e!==first),fixture.beats),/Missing scriptedBeat/);
  assert.equal(validateScriptedEventBindings(events.map(e=>({...e,scriptedBeat:e.scriptedBeat?" ["+e.scriptedBeat.toUpperCase()+"] ":""})),fixture.beats),"");
  assert.match(validateScriptedEventBindings([], [{id:""}]),/Invalid/);
  assert.match(validateScriptedEventBindings(events,[fixture.beats[0],fixture.beats[0]]),/duplicate eligible/);
});

test("a genuinely canned turn still inserts every eligible beat exactly once",()=>{
  const result=ensureScriptedEventsWithImpacts([],fixture.beats);
  assert.equal(result.inserted.length,10);
  assert.equal(result.events.length,10);
  assert.equal(validateScriptedEventBindings(result.events,fixture.beats),"");
  assert.deepEqual(result.events.map(e=>e.title),fixture.beats.map(e=>scriptedEventFor(e).title));
});

test("scripted identity survives normalization, folded provider schema, and native acceptance",()=>{
  for(const task of ["jumpForward","autoJumpForward"]){
    const lean=withScriptedBeat(getGameplayTool(task));
    const fit=fitSkipRiders({wanted:{board:true,history:true,agentReports:true},sizeOf:r=>JSON.stringify(toGeminiSchema(foldJumpTool(lean,r).schema)).length});
    const sent=toGeminiSchema(foldJumpTool(lean,fit.riders).schema);
    assert.ok(fit.fits && fit.chars<=FOLDED_SKIP_SCHEMA_BUDGET);
    assert.ok(sent.properties.events.items.required.includes("scriptedBeat"));
    const parsed=normalizeGameplayPayload(task,{events:bound()});
    assert.equal(validateScriptedEventBindings(parsed.events,fixture.beats),"");
  }
  const gameplay=fs.readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
  const reconcile=gameplay.indexOf("reconcileScriptedEventBindings(candidate.events,due)");
  const ensure=gameplay.indexOf("ensureScriptedEventsWithImpacts(candidate.events,due",reconcile);
  const check=gameplay.indexOf("validateScriptedEventBindings(candidate.events,due)",ensure);
  assert.ok(reconcile>0 && ensure>reconcile && check>ensure);
  const adopted=gameplay.indexOf("candidate.events=scripted.events;",ensure);
  const dedup=gameplay.indexOf("deduplicateAuthoredSlotEffects(candidate.events,due)",adopted);
  const assign=gameplay.indexOf("giveSegmentEventIds(candidate.events,segmentIndex)",dedup);
  assert.ok(adopted>ensure && dedup>adopted && assign>dedup && check>assign);
  assert.match(gameplay,/if \(state\.scriptedBindingFailure\) throw new Error\(state\.scriptedBindingFailure\)/);
  assert.match(gameplay,/shouldPreventDeterministicFallback\(error\) \|\| state\.scriptedBindingFailure/);
});
