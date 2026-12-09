# The language reference

Written by `scripts/build-language-reference.mjs` from the language's own tables (`src/runtime/language/`); the AI builder's prompt is made from the same function. Do not edit by hand: run the script.

## Achievement programs

```text
LANGUAGE REFERENCE — ACHIEVEMENT PROGRAMS
An ACHIEVEMENT program watches the game and unlocks when the player has done something. It may only read the world and its own variables, count progress, show a short toast, and unlock(). It never changes the world.

TEXT FORM (a small scripting language with a JavaScript feel; nothing else is accepted):
  // a comment (kept)
  var name = 0            (a number; also "text", true/false, or [] for a list of names)
  profile var name = 0    (achievements only: kept across every game on this device)
  when <trigger words> [<"date">] [(<details>)] [if <condition>] { <steps> }
    e.g. when war ended (war) if war.result == "won" { ... }
         when date reached "1914-06-28" { ... }
    (details) names what the trigger carries: war.result, war.winners. Without it, write trigger.result.
STEPS:
  if <condition> { ... } else if <condition> { ... } else { ... }
  repeat <number> { ... }
  forever { ... }        repeat until <condition> { ... }        wait <number> seconds     (a stage's only: one round a frame)
  wait until <condition>                        wait until <condition> for <number> days
  wait <number> days
  wait for <trigger words> [<"date">] [(<details>)] [if <condition>] [within <number> days] [otherwise { ... }]
  hold <condition> for <number> days [otherwise { ... }]     (if it stops being true, the otherwise block runs and the script ends)
  stop
  name = <value>     name += <number>     name -= <number>     list.add(<text>)     list.clear()
  <action>(<arguments>)                         (the actions are listed below)
VALUES:
  numbers 3 2.5 -4, "text in double quotes", true, false, player (the player's country), none (an empty slot)
  + - * /   == != < <= > >=   and or not   "Spain" in war.losers   x is "won"   x is not "won"   ( )
  details.field    list.has(<text>)    list.size    <value>(<arguments>)  e.g. regionCount(player)
  Arguments are positional, in the order listed below; trailing optional ones may be left out.
RULES:
  Countries, regions, figures and events are written by their NAMES, exactly as listed below, in "quotes". Never invent ids.
  Compare words only with ==, against the exact closed words a trigger or value gives (never by guessing at meaning).
  A variable whose name is not a plain word is written in back quotes: `wars won`. Reserved words: when if else repeat wait until for days within otherwise hold stop var profile and or not in is true false player progress none trigger define.

TRIGGERS (when <words> / wait for <words>), each with its details:
  game start — when the game begins. Details: fresh (yes/no), scenario (text), fromCommunity (yes/no)
  turn — when time passes. Details: days (number), fromDate (date), toDate (date), round (number)
  date reached "YYYY-MM-DD" — when the date reaches the date. Details: fromDate (date), toDate (date)
  event applied — when an event happens. Details: importance (minor|major), tags (list), notable (yes/no), involvesPlayer (yes/no), warRelated (yes/no)
  war started — when a war starts. Details: war (text), sideA (list), sideB (list), enemies (list), allies (list), playerRole (attacker|defender|none), involvesPlayer (yes/no)
  war joined — when a country joins a war. Details: war (text), country (country), enemies (list), allies (list), isPlayer (yes/no), involvesPlayer (yes/no)
  war ceasefire — when a war goes to ceasefire. Details: war (text), enemies (list), involvesPlayer (yes/no)
  war ended — when a war ends. Details: war (text), result (won|lost|draw|none), winners (list), losers (list), dissolved (list), enemies (list), allies (list), days (number), playerRole (attacker|defender|none), involvesPlayer (yes/no)
  region changed — when a region changes hands. Details: region (region), from (country), to (country)
  region gained — when the player gains a region. Details: region (region), from (country)
  region lost — when the player loses a region. Details: region (region), to (country)
  polity founded — when a country is founded. Details: country (country)
  polity dissolved — when a country falls. Details: country (country), reason (dissolved|landless), by (country), isPlayer (yes/no)
  puppet changed — when a puppet arrangement changes. Details: overlord (country), puppet (country), kind (protectorate|satellite|client), change (installed|released|annexed|revolted), involvesPlayer (yes/no)
  treaty signed — when a treaty is signed. Details: type (any|alliance|mutual_defense|guarantee|non_aggression|friendship_consultation|trade_economic|military_cooperation|military_access|neutrality|peace_settlement|other), parties (list), others (list), guarantor (country), involvesPlayer (yes/no), withGroup (yes/no)
  treaty ended — when a treaty ends. Details: type (any|alliance|mutual_defense|guarantee|non_aggression|friendship_consultation|trade_economic|military_cooperation|military_access|neutrality|peace_settlement|other), parties (list), others (list), how (ended|expired|suspended), broken (yes/no), involvesPlayer (yes/no)
  treaty offer answered — when a treaty offer is answered. Details: from (country), to (country), type (any|alliance|mutual_defense|guarantee|non_aggression|friendship_consultation|trade_economic|military_cooperation|military_access|neutrality|peace_settlement|other), answer (signed|declined|withdrawn|lapsed), involvesPlayer (yes/no)
  peace offer answered — when a peace offer is answered. Details: from (country), to (country), answer (accepted|declined|lapsed), involvesPlayer (yes/no)
  relation changed — when relations change. Details: other (country), a (country), b (country), fromScore (number), toScore (number), fromStatus (any|friendly|cordial|neutral|cautious|strained|hostile|rival|unknown), toStatus (any|friendly|cordial|neutral|cautious|strained|hostile|rival|unknown), involvesPlayer (yes/no)
  project started — when a project starts. Details: owner (country), isPlayer (yes/no)
  project completed — when a project is completed. Details: owner (country), isPlayer (yes/no)
  project failed — when a project fails. Details: owner (country), isPlayer (yes/no), cancelled (yes/no)
  structure built — when a structure is built. Details: owner (country), family (any|settlement|military|resource|infrastructure|industry-science|diplomatic|landmark), isPlayer (yes/no)
  structure lost — when a structure is lost. Details: owner (country), family (any|settlement|military|resource|infrastructure|industry-science|diplomatic|landmark), isPlayer (yes/no)
  unit created — when a unit is raised. Details: owner (country), unitType (any|infantry|armor|air|naval|artillery|garrison), isPlayer (yes/no)
  unit destroyed — when a unit is destroyed. Details: owner (country), unitType (any|infantry|armor|air|naval|artillery|garrison), isPlayer (yes/no), enemyOfPlayer (yes/no)
  spy changed — when a spy's status changes. Details: owner (country), target (country), change (deployed|discovered|turned|exposed|recalled|dead), ownedByPlayer (yes/no), targetsPlayer (yes/no)
  stat changed — when a figure changes. Details: country (country), stat (stat name), before (number), after (number), delta (number), isPlayer (yes/no)
  player country changed — when the player's country changes. Details: from (country), to (country), renamed (yes/no)
  group formed — when a group forms. Details: group (group name)
  group ended — when a group ends. Details: group (group name), foughtPlayer (yes/no)
  message sent — when the player sends a message. Details: to (list), group (yes/no)
  statement made — when a public statement is made. Details: country (country), audience (domestic|foreign-public|worldwide|institution), to (text), isPlayer (yes/no)
  loan taken — when a loan is taken. Details: country (country), amount (number), interest (number), years (number), fromMarket (yes/no), kind (market|recorded|project), lender (country), isPlayer (yes/no)
  achievement unlocked — when an achievement is unlocked. Details: achievement (achievement name), global (yes/no)

VALUES (read the world; usable in conditions and arguments):
  date() → text: the date
  year() → number: the year
  daysPlayed() → number: days played
  yearsPlayed() → number: years played
  round() → number: the turn number
  difficulty() → text: the difficulty
  scenarioName() → text: the scenario's name
  sharedGame() → bool: a shared game
  min(a: number, b: number) → number: the smaller of a and b
  max(a: number, b: number) → number: the larger of a and b
  abs(a: number) → number: a without its sign
  roundOff(a: number) → number: a rounded
  length(list: list) → number: how many in list
  item(list: list, index: number) → text: name index of list
  dateAfter(a: date, b: date) → bool: a is after b
  regionCount(country: country) → number: regions held by country
  regionShare(country: country) → number: percent of the map held by country
  regionTotal() → number: regions on the map
  regionRank(country: country) → number: size rank of country
  largestCountry() → text: the largest country
  regionOwner(region: region) → text: holder of region
  ownsRegion(country: country, region: region) → bool: country holds region
  polityExists(country: country) → bool: country exists
  polityCount() → number: number of countries
  stat(country: country, stat: stat name) → number: stat of country
  relation(a: country, b: country) → number: relations between a and b
  relationStatus(a: country, b: country) → text: relationship between a and b
  relationCount(country: country, status: relationStatus name) → number: countries country is status with
  treatyInForce(type: treatyType name, a: country, b: country?) → bool: type in force between a and b
  treatyCount(country: country, type: treatyType name) → number: type treaties of country
  puppetCount(country: country) → number: puppets of country
  overlordOf(country: country) → text: overlord of country
  atWar(a: country, b: country?) → bool: a is at war with b
  warCount(country: country) → number: wars country is fighting
  everAtWar(a: country, b: country) → bool: a has fought b
  warsWon(country: country) → number: wars won by country
  warsLost(country: country) → number: wars lost by country
  unitCount(country: country, unitType: unitType name) → number: unitType units of country
  structureCount(country: country, family: structureFamily name) → number: family structures of country
  spyCount(country: country, status: spyStatus name) → number: status spies of country
  projectCount(country: country, status: projectStatus name) → number: status projects of country
  groupExists(group: group name) → bool: the group group exists
  isGroup(country: country) → bool: country is a group
  groupCount() → number: number of groups
  groupRegions(group: group name) → number: regions controlled by group
  achievementsUnlocked() → number: achievements unlocked
  achievementUnlocked(achievement: achievement name) → bool: the achievement achievement is unlocked

ACTIONS (steps written as calls):
  unlock(): unlock this achievement
  toast("text"): show the message text

CLOSED WORDS (compare details and pass arguments with exactly these):
  warResult: won, lost, draw, none
  playerRole: attacker, defender, none
  treatyEnd: ended, expired, suspended
  polityEnd: dissolved, landless
  puppetStatus: installed, released, annexed, revolted
  puppetKind: protectorate, satellite, client
  spyChange: deployed, discovered, turned, exposed, recalled, dead
  spyStatus: any, active, discovered, turned, exposed, recalled, dead
  treatyAnswer: signed, declined, withdrawn, lapsed
  peaceAnswer: accepted, declined, lapsed
  relationStatus: any, friendly, cordial, neutral, cautious, strained, hostile, rival, unknown
  projectStatus: any, open, complete, failed, cancelled, planning, active, stalled, paused
  eventImportance: minor, major
  statementAudience: domestic, foreign-public, worldwide, institution
  strikeHits: armies, fleets, both
  loanKind: market, recorded, project
  treatyType: any, alliance, mutual_defense, guarantee, non_aggression, friendship_consultation, trade_economic, military_cooperation, military_access, neutrality, peace_settlement, other
  structureFamily: any, settlement, military, resource, infrastructure, industry-science, diplomatic, landmark
  unitType: any, infantry, armor, air, naval, artillery, garrison
  stat (figure): reputation, intelligence, warWeariness, warResources, stability, and the sheet's own paths such as economy.gdp, military.land, population.total, indices.<name>, and a scenario's own statistics as customStats.<name>

EXAMPLE:
// Win three wars against the largest country of the map.
var wins = 0

when war ended (war) if war.result == "won" and largestCountry() in war.losers {
  wins += 1
  progress += 1
  if wins >= 3 {
    unlock()
  }
}

BUDGET: at most 16 scripts, 24 variables, 600 values and steps in all, nesting 24 deep; texts at most 200 letters; a script runs at most 5000 steps at a time. A program past its budget is refused whole.
```

## Event programs

```text
LANGUAGE REFERENCE — EVENT PROGRAMS
A SCRIPTED EVENT program belongs to one scripted event of the scenario. It decides WHEN the event happens (happen()) and what the engine then does to the world, through the actions below. The AI is told what happened and narrates it; the AI never decides whether the event happens. Effects of one run land together when the run ends, so a value read after an action in the same run still sees the world as it was before.

TEXT FORM (a small scripting language with a JavaScript feel; nothing else is accepted):
  // a comment (kept)
  var name = 0            (a number; also "text", true/false, or [] for a list of names)
  profile var name = 0    (achievements only: kept across every game on this device)
  when <trigger words> [<"date">] [(<details>)] [if <condition>] { <steps> }
    e.g. when war ended (war) if war.result == "won" { ... }
         when date reached "1914-06-28" { ... }
    (details) names what the trigger carries: war.result, war.winners. Without it, write trigger.result.
STEPS:
  if <condition> { ... } else if <condition> { ... } else { ... }
  repeat <number> { ... }
  forever { ... }        repeat until <condition> { ... }        wait <number> seconds     (a stage's only: one round a frame)
  wait until <condition>                        wait until <condition> for <number> days
  wait <number> days
  wait for <trigger words> [<"date">] [(<details>)] [if <condition>] [within <number> days] [otherwise { ... }]
  hold <condition> for <number> days [otherwise { ... }]     (if it stops being true, the otherwise block runs and the script ends)
  stop
  name = <value>     name += <number>     name -= <number>     list.add(<text>)     list.clear()
  <action>(<arguments>)                         (the actions are listed below)
VALUES:
  numbers 3 2.5 -4, "text in double quotes", true, false, player (the player's country), none (an empty slot)
  + - * /   == != < <= > >=   and or not   "Spain" in war.losers   x is "won"   x is not "won"   ( )
  details.field    list.has(<text>)    list.size    <value>(<arguments>)  e.g. regionCount(player)
  Arguments are positional, in the order listed below; trailing optional ones may be left out.
RULES:
  Countries, regions, figures and events are written by their NAMES, exactly as listed below, in "quotes". Never invent ids.
  Compare words only with ==, against the exact closed words a trigger or value gives (never by guessing at meaning).
  A variable whose name is not a plain word is written in back quotes: `wars won`. Reserved words: when if else repeat wait until for days within otherwise hold stop var profile and or not in is true false player progress none trigger define.
  (profile var is not allowed here: variables are kept for the game only.)

TRIGGERS (when <words> / wait for <words>), each with its details:
  game start — when the game begins. Details: fresh (yes/no), scenario (text), fromCommunity (yes/no)
  turn — when time passes. Details: days (number), fromDate (date), toDate (date), round (number)
  date reached "YYYY-MM-DD" — when the date reaches the date. Details: fromDate (date), toDate (date)
  event applied — when an event happens. Details: importance (minor|major), tags (list), notable (yes/no), involvesPlayer (yes/no), warRelated (yes/no)
  war started — when a war starts. Details: war (text), sideA (list), sideB (list), enemies (list), allies (list), playerRole (attacker|defender|none), involvesPlayer (yes/no)
  war joined — when a country joins a war. Details: war (text), country (country), enemies (list), allies (list), isPlayer (yes/no), involvesPlayer (yes/no)
  war ceasefire — when a war goes to ceasefire. Details: war (text), enemies (list), involvesPlayer (yes/no)
  war ended — when a war ends. Details: war (text), result (won|lost|draw|none), winners (list), losers (list), dissolved (list), enemies (list), allies (list), days (number), playerRole (attacker|defender|none), involvesPlayer (yes/no)
  region changed — when a region changes hands. Details: region (region), from (country), to (country)
  region gained — when the player gains a region. Details: region (region), from (country)
  region lost — when the player loses a region. Details: region (region), to (country)
  polity founded — when a country is founded. Details: country (country)
  polity dissolved — when a country falls. Details: country (country), reason (dissolved|landless), by (country), isPlayer (yes/no)
  puppet changed — when a puppet arrangement changes. Details: overlord (country), puppet (country), kind (protectorate|satellite|client), change (installed|released|annexed|revolted), involvesPlayer (yes/no)
  treaty signed — when a treaty is signed. Details: type (any|alliance|mutual_defense|guarantee|non_aggression|friendship_consultation|trade_economic|military_cooperation|military_access|neutrality|peace_settlement|other), parties (list), others (list), guarantor (country), involvesPlayer (yes/no), withGroup (yes/no)
  treaty ended — when a treaty ends. Details: type (any|alliance|mutual_defense|guarantee|non_aggression|friendship_consultation|trade_economic|military_cooperation|military_access|neutrality|peace_settlement|other), parties (list), others (list), how (ended|expired|suspended), broken (yes/no), involvesPlayer (yes/no)
  treaty offer answered — when a treaty offer is answered. Details: from (country), to (country), type (any|alliance|mutual_defense|guarantee|non_aggression|friendship_consultation|trade_economic|military_cooperation|military_access|neutrality|peace_settlement|other), answer (signed|declined|withdrawn|lapsed), involvesPlayer (yes/no)
  peace offer answered — when a peace offer is answered. Details: from (country), to (country), answer (accepted|declined|lapsed), involvesPlayer (yes/no)
  relation changed — when relations change. Details: other (country), a (country), b (country), fromScore (number), toScore (number), fromStatus (any|friendly|cordial|neutral|cautious|strained|hostile|rival|unknown), toStatus (any|friendly|cordial|neutral|cautious|strained|hostile|rival|unknown), involvesPlayer (yes/no)
  project started — when a project starts. Details: owner (country), isPlayer (yes/no)
  project completed — when a project is completed. Details: owner (country), isPlayer (yes/no)
  project failed — when a project fails. Details: owner (country), isPlayer (yes/no), cancelled (yes/no)
  structure built — when a structure is built. Details: owner (country), family (any|settlement|military|resource|infrastructure|industry-science|diplomatic|landmark), isPlayer (yes/no)
  structure lost — when a structure is lost. Details: owner (country), family (any|settlement|military|resource|infrastructure|industry-science|diplomatic|landmark), isPlayer (yes/no)
  unit created — when a unit is raised. Details: owner (country), unitType (any|infantry|armor|air|naval|artillery|garrison), isPlayer (yes/no)
  unit destroyed — when a unit is destroyed. Details: owner (country), unitType (any|infantry|armor|air|naval|artillery|garrison), isPlayer (yes/no), enemyOfPlayer (yes/no)
  spy changed — when a spy's status changes. Details: owner (country), target (country), change (deployed|discovered|turned|exposed|recalled|dead), ownedByPlayer (yes/no), targetsPlayer (yes/no)
  stat changed — when a figure changes. Details: country (country), stat (stat name), before (number), after (number), delta (number), isPlayer (yes/no)
  player country changed — when the player's country changes. Details: from (country), to (country), renamed (yes/no)
  group formed — when a group forms. Details: group (group name)
  group ended — when a group ends. Details: group (group name), foughtPlayer (yes/no)
  message sent — when the player sends a message. Details: to (list), group (yes/no)
  statement made — when a public statement is made. Details: country (country), audience (domestic|foreign-public|worldwide|institution), to (text), isPlayer (yes/no)
  loan taken — when a loan is taken. Details: country (country), amount (number), interest (number), years (number), fromMarket (yes/no), kind (market|recorded|project), lender (country), isPlayer (yes/no)
  scripted event — when a scripted event happens. Details: event (scriptedEvent name), outcome (text), byProgram (yes/no)
  called — when this event is called (only this program hears it). Details: caller (scriptedEvent name)

VALUES (read the world; usable in conditions and arguments):
  date() → text: the date
  year() → number: the year
  daysPlayed() → number: days played
  yearsPlayed() → number: years played
  round() → number: the turn number
  difficulty() → text: the difficulty
  scenarioName() → text: the scenario's name
  sharedGame() → bool: a shared game
  min(a: number, b: number) → number: the smaller of a and b
  max(a: number, b: number) → number: the larger of a and b
  abs(a: number) → number: a without its sign
  roundOff(a: number) → number: a rounded
  length(list: list) → number: how many in list
  item(list: list, index: number) → text: name index of list
  dateAfter(a: date, b: date) → bool: a is after b
  regionCount(country: country) → number: regions held by country
  regionShare(country: country) → number: percent of the map held by country
  regionTotal() → number: regions on the map
  regionRank(country: country) → number: size rank of country
  largestCountry() → text: the largest country
  regionOwner(region: region) → text: holder of region
  ownsRegion(country: country, region: region) → bool: country holds region
  polityExists(country: country) → bool: country exists
  polityCount() → number: number of countries
  stat(country: country, stat: stat name) → number: stat of country
  relation(a: country, b: country) → number: relations between a and b
  relationStatus(a: country, b: country) → text: relationship between a and b
  relationCount(country: country, status: relationStatus name) → number: countries country is status with
  treatyInForce(type: treatyType name, a: country, b: country?) → bool: type in force between a and b
  treatyCount(country: country, type: treatyType name) → number: type treaties of country
  puppetCount(country: country) → number: puppets of country
  overlordOf(country: country) → text: overlord of country
  atWar(a: country, b: country?) → bool: a is at war with b
  warCount(country: country) → number: wars country is fighting
  everAtWar(a: country, b: country) → bool: a has fought b
  warsWon(country: country) → number: wars won by country
  warsLost(country: country) → number: wars lost by country
  unitCount(country: country, unitType: unitType name) → number: unitType units of country
  structureCount(country: country, family: structureFamily name) → number: family structures of country
  spyCount(country: country, status: spyStatus name) → number: status spies of country
  projectCount(country: country, status: projectStatus name) → number: status projects of country
  groupExists(group: group name) → bool: the group group exists
  isGroup(country: country) → bool: country is a group
  groupCount() → number: number of groups
  groupRegions(group: group name) → number: regions controlled by group
  chance(percent: number) → bool: chance of percent percent
  random(min: number, max: number) → number: a random number from min to max
  join(a: any, b: any) → text: a joined with b
  answer() → text: the player's answer
  happened(event: scriptedEvent name) → bool: the event event has happened
  rulesHold() → bool: this event's conditions hold
  treasury(country: country) → number: cash in the Treasury of country (millions)
  revenue(country: country) → number: revenue of country per 30 days (millions)
  spending(country: country) → number: ordinary spending of country per 30 days (millions)
  revenueLine(country: country, line: text) → number: the revenue line line of country (millions)
  spendingLine(country: country, line: text) → number: the spending line line of country (millions)
  debt(country: country) → number: what country owes on its loans (millions)
  loanCount(country: country) → number: loans country owes on
  loanInterest(country: country) → number: interest on the loans of country (percent a year)
  arrears(country: country) → number: what country has left unpaid (millions)
  statementCount(country: country) → number: public statements made by country
  mod(a: number, b: number) → number: a mod b
  power(a: number, b: number) → number: a to the power b
  sqrt(a: number) → number: square root of a
  floor(a: number) → number: a rounded down
  ceiling(a: number) → number: a rounded up
  sin(a: number) → number: sin of a
  cos(a: number) → number: cos of a
  tan(a: number) → number: tan of a
  ln(a: number) → number: ln of a
  letterOf(index: number, text: text) → text: letter index of text
  textLength(text: text) → number: length of text
  textContains(text: text, part: text) → bool: text contains part

ACTIONS (steps written as calls):
  toast("text"): show the message text
  message(text: text): show the message text
  notice(title: text, text: text): show a notice titled title saying text
  happen(outcome: text?): this event happens, with the outcome outcome [changes the world]
  callEvent(event: scriptedEvent name): call the event event [changes the world]
  addEvent(title: text, text: text): write an event into the history titled title saying text [changes the world]
  tellAi(text: text): tell the AI text [changes the world]
  ask(question: text, a: text, b: text, c: text?, d: text?): ask the player question with the answers a b c d [the script waits for the answer]
  changeStat(country: country, stat: stat name, by: number): change stat of country by by [changes the world]
  setStat(country: country, stat: stat name, to: number): set stat of country to to [changes the world]
  moveRegion(region: region, to: country): give region to to [changes the world]
  dissolveCountry(country: country, heir: country?): dissolve country, its land to heir [changes the world]
  startWar(attacker: country, defender: country, name: text?): attacker goes to war with defender, named name [changes the world]
  endWar(a: country, b: country, loser: country?): end the war between a and b, lost by loser [changes the world]
  signTreaty(type: treatyType name, a: country, b: country): a and b sign type [changes the world]
  endTreaty(type: treatyType name, a: country, b: country): end type between a and b [changes the world]
  changeRelation(a: country, b: country, by: number): change relations between a and b by by [changes the world]
  addUnits(country: country, unitType: unitType name, count: number, region: region?): raise count unitType units for country in region [changes the world]

CLOSED WORDS (compare details and pass arguments with exactly these):
  warResult: won, lost, draw, none
  playerRole: attacker, defender, none
  treatyEnd: ended, expired, suspended
  polityEnd: dissolved, landless
  puppetStatus: installed, released, annexed, revolted
  puppetKind: protectorate, satellite, client
  spyChange: deployed, discovered, turned, exposed, recalled, dead
  spyStatus: any, active, discovered, turned, exposed, recalled, dead
  treatyAnswer: signed, declined, withdrawn, lapsed
  peaceAnswer: accepted, declined, lapsed
  relationStatus: any, friendly, cordial, neutral, cautious, strained, hostile, rival, unknown
  projectStatus: any, open, complete, failed, cancelled, planning, active, stalled, paused
  eventImportance: minor, major
  statementAudience: domestic, foreign-public, worldwide, institution
  strikeHits: armies, fleets, both
  loanKind: market, recorded, project
  treatyType: any, alliance, mutual_defense, guarantee, non_aggression, friendship_consultation, trade_economic, military_cooperation, military_access, neutrality, peace_settlement, other
  structureFamily: any, settlement, military, resource, infrastructure, industry-science, diplomatic, landmark
  unitType: any, infantry, armor, air, naval, artillery, garrison
  stat (figure): reputation, intelligence, warWeariness, warResources, stability, and the sheet's own paths such as economy.gdp, military.land, population.total, indices.<name>, and a scenario's own statistics as customStats.<name>
  Money (treasury, revenue, spending, revenueLine, spendingLine, debt, arrears) is in millions of 2026 US dollars, revenue, spending and budget lines per 30 days; loanInterest is a percentage a year. They read the player's own country's books only (the game shows no other's): another country's are none, and so is every one in a shared game, and on a sprite while the newest time skip's events are still being shown (as the Treasury card hides them). A loan taken's kind is market (borrowed from a market), recorded (a loan of the historical record: its years count from its contract) or project (a lender financing projects). A statement made is heard once it is final, taken in by a time skip: until then the player may withdraw it, and one withdrawn is never heard or counted.

EXAMPLE:
// The crisis: a war, then the player chooses.
when date reached "1914-06-28" {
  happen("The archduke is shot")
  startWar("Austria-Hungary", "Serbia", "The July Crisis")
  ask("Russia's ministers ask what to do.", "Mobilise", "Stand aside")
  if answer() == "Mobilise" {
    startWar("Russia", "Austria-Hungary")
    changeStat("Russia", "stability", -5)
  } else {
    changeRelation("Russia", "Serbia", -20)
    message("Russia stands aside.")
  }
}

BUDGET: at most 24 scripts, 32 variables, 1200 values and steps in all, nesting 24 deep; texts at most 200 letters; a script runs at most 5000 steps at a time. A program past its budget is refused whole.
```

## Mod programs

```text
LANGUAGE REFERENCE — MOD PROGRAMS
A MOD program runs in every game that uses the mod. It may read the world, keep variables and the mod's own figures (modStat, setModStat, changeModStat, shown in the country panel), answer its panel buttons, talk to the player, and change the world through the actions below. A mod whose programs use any action that changes the world means the games using it earn none of the game's own achievements. Effects of one run land together when the run ends. It may also send the mod's sprites a message (sendToStage, heard there as 'game message') and hear them (when stage message). sendToMods(text) sends a text to every OTHER mod of the game, which hear it as 'when mod message (m)' with m.from (the sending mod's name) and m.text; it changes nothing by itself. For what a strike of the mod's sprites does where it lands: damageUnitsNear(lat, lon, km, by) takes strength off every air wing near a place at once, and the armies and fleets near it are struck as time next passes, by the war's own rules (an army dug in loses half; one worn down breaks and falls back; a fleet worn to nothing goes down). strikeForces(target, hits, by, striker, days) strikes the armies, the fleets or both (hits: armies|fleets|both) of a unit by its name, of a region or of a country ("unit: X", "region: X" or "country: X" where a name is several), for by strength (1 to 100), struck by a country whose own are spared (or by nobody), days after time next begins to pass (0 to 30); at most 24 strikes wait at once, and one at nothing that is there is refused.

TEXT FORM (a small scripting language with a JavaScript feel; nothing else is accepted):
  // a comment (kept)
  var name = 0            (a number; also "text", true/false, or [] for a list of names)
  profile var name = 0    (achievements only: kept across every game on this device)
  when <trigger words> [<"date">] [(<details>)] [if <condition>] { <steps> }
    e.g. when war ended (war) if war.result == "won" { ... }
         when date reached "1914-06-28" { ... }
    (details) names what the trigger carries: war.result, war.winners. Without it, write trigger.result.
STEPS:
  if <condition> { ... } else if <condition> { ... } else { ... }
  repeat <number> { ... }
  forever { ... }        repeat until <condition> { ... }        wait <number> seconds     (a stage's only: one round a frame)
  wait until <condition>                        wait until <condition> for <number> days
  wait <number> days
  wait for <trigger words> [<"date">] [(<details>)] [if <condition>] [within <number> days] [otherwise { ... }]
  hold <condition> for <number> days [otherwise { ... }]     (if it stops being true, the otherwise block runs and the script ends)
  stop
  name = <value>     name += <number>     name -= <number>     list.add(<text>)     list.clear()
  <action>(<arguments>)                         (the actions are listed below)
VALUES:
  numbers 3 2.5 -4, "text in double quotes", true, false, player (the player's country), none (an empty slot)
  + - * /   == != < <= > >=   and or not   "Spain" in war.losers   x is "won"   x is not "won"   ( )
  details.field    list.has(<text>)    list.size    <value>(<arguments>)  e.g. regionCount(player)
  Arguments are positional, in the order listed below; trailing optional ones may be left out.
RULES:
  Countries, regions, figures and events are written by their NAMES, exactly as listed below, in "quotes". Never invent ids.
  Compare words only with ==, against the exact closed words a trigger or value gives (never by guessing at meaning).
  A variable whose name is not a plain word is written in back quotes: `wars won`. Reserved words: when if else repeat wait until for days within otherwise hold stop var profile and or not in is true false player progress none trigger define.
  (profile var is not allowed here: variables are kept for the game only.)

TRIGGERS (when <words> / wait for <words>), each with its details:
  game start — when the game begins. Details: fresh (yes/no), scenario (text), fromCommunity (yes/no)
  turn — when time passes. Details: days (number), fromDate (date), toDate (date), round (number)
  date reached "YYYY-MM-DD" — when the date reaches the date. Details: fromDate (date), toDate (date)
  event applied — when an event happens. Details: importance (minor|major), tags (list), notable (yes/no), involvesPlayer (yes/no), warRelated (yes/no)
  war started — when a war starts. Details: war (text), sideA (list), sideB (list), enemies (list), allies (list), playerRole (attacker|defender|none), involvesPlayer (yes/no)
  war joined — when a country joins a war. Details: war (text), country (country), enemies (list), allies (list), isPlayer (yes/no), involvesPlayer (yes/no)
  war ceasefire — when a war goes to ceasefire. Details: war (text), enemies (list), involvesPlayer (yes/no)
  war ended — when a war ends. Details: war (text), result (won|lost|draw|none), winners (list), losers (list), dissolved (list), enemies (list), allies (list), days (number), playerRole (attacker|defender|none), involvesPlayer (yes/no)
  region changed — when a region changes hands. Details: region (region), from (country), to (country)
  region gained — when the player gains a region. Details: region (region), from (country)
  region lost — when the player loses a region. Details: region (region), to (country)
  polity founded — when a country is founded. Details: country (country)
  polity dissolved — when a country falls. Details: country (country), reason (dissolved|landless), by (country), isPlayer (yes/no)
  puppet changed — when a puppet arrangement changes. Details: overlord (country), puppet (country), kind (protectorate|satellite|client), change (installed|released|annexed|revolted), involvesPlayer (yes/no)
  treaty signed — when a treaty is signed. Details: type (any|alliance|mutual_defense|guarantee|non_aggression|friendship_consultation|trade_economic|military_cooperation|military_access|neutrality|peace_settlement|other), parties (list), others (list), guarantor (country), involvesPlayer (yes/no), withGroup (yes/no)
  treaty ended — when a treaty ends. Details: type (any|alliance|mutual_defense|guarantee|non_aggression|friendship_consultation|trade_economic|military_cooperation|military_access|neutrality|peace_settlement|other), parties (list), others (list), how (ended|expired|suspended), broken (yes/no), involvesPlayer (yes/no)
  treaty offer answered — when a treaty offer is answered. Details: from (country), to (country), type (any|alliance|mutual_defense|guarantee|non_aggression|friendship_consultation|trade_economic|military_cooperation|military_access|neutrality|peace_settlement|other), answer (signed|declined|withdrawn|lapsed), involvesPlayer (yes/no)
  peace offer answered — when a peace offer is answered. Details: from (country), to (country), answer (accepted|declined|lapsed), involvesPlayer (yes/no)
  relation changed — when relations change. Details: other (country), a (country), b (country), fromScore (number), toScore (number), fromStatus (any|friendly|cordial|neutral|cautious|strained|hostile|rival|unknown), toStatus (any|friendly|cordial|neutral|cautious|strained|hostile|rival|unknown), involvesPlayer (yes/no)
  project started — when a project starts. Details: owner (country), isPlayer (yes/no)
  project completed — when a project is completed. Details: owner (country), isPlayer (yes/no)
  project failed — when a project fails. Details: owner (country), isPlayer (yes/no), cancelled (yes/no)
  structure built — when a structure is built. Details: owner (country), family (any|settlement|military|resource|infrastructure|industry-science|diplomatic|landmark), isPlayer (yes/no)
  structure lost — when a structure is lost. Details: owner (country), family (any|settlement|military|resource|infrastructure|industry-science|diplomatic|landmark), isPlayer (yes/no)
  unit created — when a unit is raised. Details: owner (country), unitType (any|infantry|armor|air|naval|artillery|garrison), isPlayer (yes/no)
  unit destroyed — when a unit is destroyed. Details: owner (country), unitType (any|infantry|armor|air|naval|artillery|garrison), isPlayer (yes/no), enemyOfPlayer (yes/no)
  spy changed — when a spy's status changes. Details: owner (country), target (country), change (deployed|discovered|turned|exposed|recalled|dead), ownedByPlayer (yes/no), targetsPlayer (yes/no)
  stat changed — when a figure changes. Details: country (country), stat (stat name), before (number), after (number), delta (number), isPlayer (yes/no)
  player country changed — when the player's country changes. Details: from (country), to (country), renamed (yes/no)
  group formed — when a group forms. Details: group (group name)
  group ended — when a group ends. Details: group (group name), foughtPlayer (yes/no)
  message sent — when the player sends a message. Details: to (list), group (yes/no)
  statement made — when a public statement is made. Details: country (country), audience (domestic|foreign-public|worldwide|institution), to (text), isPlayer (yes/no)
  loan taken — when a loan is taken. Details: country (country), amount (number), interest (number), years (number), fromMarket (yes/no), kind (market|recorded|project), lender (country), isPlayer (yes/no)
  achievement unlocked — when an achievement is unlocked. Details: achievement (achievement name), global (yes/no)
  scripted event — when a scripted event happens. Details: event (scriptedEvent name), outcome (text), byProgram (yes/no)
  panel button — when a button of this mod is pressed (only this program hears it). Details: panel (panel name), button (panelButton name)
  stage message — when this mod's sprites send a message (only this program hears it). Details: text (text)
  mod message — when another mod sends a message. Details: from (text), text (text)

VALUES (read the world; usable in conditions and arguments):
  date() → text: the date
  year() → number: the year
  daysPlayed() → number: days played
  yearsPlayed() → number: years played
  round() → number: the turn number
  difficulty() → text: the difficulty
  scenarioName() → text: the scenario's name
  sharedGame() → bool: a shared game
  min(a: number, b: number) → number: the smaller of a and b
  max(a: number, b: number) → number: the larger of a and b
  abs(a: number) → number: a without its sign
  roundOff(a: number) → number: a rounded
  length(list: list) → number: how many in list
  item(list: list, index: number) → text: name index of list
  dateAfter(a: date, b: date) → bool: a is after b
  regionCount(country: country) → number: regions held by country
  regionShare(country: country) → number: percent of the map held by country
  regionTotal() → number: regions on the map
  regionRank(country: country) → number: size rank of country
  largestCountry() → text: the largest country
  regionOwner(region: region) → text: holder of region
  ownsRegion(country: country, region: region) → bool: country holds region
  polityExists(country: country) → bool: country exists
  polityCount() → number: number of countries
  stat(country: country, stat: stat name) → number: stat of country
  relation(a: country, b: country) → number: relations between a and b
  relationStatus(a: country, b: country) → text: relationship between a and b
  relationCount(country: country, status: relationStatus name) → number: countries country is status with
  treatyInForce(type: treatyType name, a: country, b: country?) → bool: type in force between a and b
  treatyCount(country: country, type: treatyType name) → number: type treaties of country
  puppetCount(country: country) → number: puppets of country
  overlordOf(country: country) → text: overlord of country
  atWar(a: country, b: country?) → bool: a is at war with b
  warCount(country: country) → number: wars country is fighting
  everAtWar(a: country, b: country) → bool: a has fought b
  warsWon(country: country) → number: wars won by country
  warsLost(country: country) → number: wars lost by country
  unitCount(country: country, unitType: unitType name) → number: unitType units of country
  structureCount(country: country, family: structureFamily name) → number: family structures of country
  spyCount(country: country, status: spyStatus name) → number: status spies of country
  projectCount(country: country, status: projectStatus name) → number: status projects of country
  groupExists(group: group name) → bool: the group group exists
  isGroup(country: country) → bool: country is a group
  groupCount() → number: number of groups
  groupRegions(group: group name) → number: regions controlled by group
  achievementsUnlocked() → number: achievements unlocked
  achievementUnlocked(achievement: achievement name) → bool: the achievement achievement is unlocked
  chance(percent: number) → bool: chance of percent percent
  random(min: number, max: number) → number: a random number from min to max
  join(a: any, b: any) → text: a joined with b
  answer() → text: the player's answer
  happened(event: scriptedEvent name) → bool: the event event has happened
  modStat(country: country, stat: modStat name) → number: stat of country (this mod's)
  treasury(country: country) → number: cash in the Treasury of country (millions)
  revenue(country: country) → number: revenue of country per 30 days (millions)
  spending(country: country) → number: ordinary spending of country per 30 days (millions)
  revenueLine(country: country, line: text) → number: the revenue line line of country (millions)
  spendingLine(country: country, line: text) → number: the spending line line of country (millions)
  debt(country: country) → number: what country owes on its loans (millions)
  loanCount(country: country) → number: loans country owes on
  loanInterest(country: country) → number: interest on the loans of country (percent a year)
  arrears(country: country) → number: what country has left unpaid (millions)
  statementCount(country: country) → number: public statements made by country
  mod(a: number, b: number) → number: a mod b
  power(a: number, b: number) → number: a to the power b
  sqrt(a: number) → number: square root of a
  floor(a: number) → number: a rounded down
  ceiling(a: number) → number: a rounded up
  sin(a: number) → number: sin of a
  cos(a: number) → number: cos of a
  tan(a: number) → number: tan of a
  ln(a: number) → number: ln of a
  letterOf(index: number, text: text) → text: letter index of text
  textLength(text: text) → number: length of text
  textContains(text: text, part: text) → bool: text contains part

ACTIONS (steps written as calls):
  toast("text"): show the message text
  message(text: text): show the message text
  notice(title: text, text: text): show a notice titled title saying text
  callEvent(event: scriptedEvent name): call the event event [changes the world]
  addEvent(title: text, text: text): write an event into the history titled title saying text [changes the world]
  tellAi(text: text): tell the AI text [changes the world]
  ask(question: text, a: text, b: text, c: text?, d: text?): ask the player question with the answers a b c d [the script waits for the answer]
  changeStat(country: country, stat: stat name, by: number): change stat of country by by [changes the world]
  setStat(country: country, stat: stat name, to: number): set stat of country to to [changes the world]
  moveRegion(region: region, to: country): give region to to [changes the world]
  dissolveCountry(country: country, heir: country?): dissolve country, its land to heir [changes the world]
  startWar(attacker: country, defender: country, name: text?): attacker goes to war with defender, named name [changes the world]
  endWar(a: country, b: country, loser: country?): end the war between a and b, lost by loser [changes the world]
  signTreaty(type: treatyType name, a: country, b: country): a and b sign type [changes the world]
  endTreaty(type: treatyType name, a: country, b: country): end type between a and b [changes the world]
  changeRelation(a: country, b: country, by: number): change relations between a and b by by [changes the world]
  addUnits(country: country, unitType: unitType name, count: number, region: region?): raise count unitType units for country in region [changes the world]
  damageUnitsNear(lat: number, lon: number, km: number, by: number): units within km km of latitude lat longitude lon lose by strength [changes the world]
  strikeForces(target: text, hits: strikeHits name, by: number, striker: country?, days: number?): strike the hits of target for by strength, by striker, in days days [changes the world]
  setModStat(country: country, stat: modStat name, to: number): set this mod's stat of country to to
  changeModStat(country: country, stat: modStat name, by: number): change this mod's stat of country by by
  sendToStage(text: text): tell this mod's sprites text
  sendToMods(text: text): tell the other mods text

CLOSED WORDS (compare details and pass arguments with exactly these):
  warResult: won, lost, draw, none
  playerRole: attacker, defender, none
  treatyEnd: ended, expired, suspended
  polityEnd: dissolved, landless
  puppetStatus: installed, released, annexed, revolted
  puppetKind: protectorate, satellite, client
  spyChange: deployed, discovered, turned, exposed, recalled, dead
  spyStatus: any, active, discovered, turned, exposed, recalled, dead
  treatyAnswer: signed, declined, withdrawn, lapsed
  peaceAnswer: accepted, declined, lapsed
  relationStatus: any, friendly, cordial, neutral, cautious, strained, hostile, rival, unknown
  projectStatus: any, open, complete, failed, cancelled, planning, active, stalled, paused
  eventImportance: minor, major
  statementAudience: domestic, foreign-public, worldwide, institution
  strikeHits: armies, fleets, both
  loanKind: market, recorded, project
  treatyType: any, alliance, mutual_defense, guarantee, non_aggression, friendship_consultation, trade_economic, military_cooperation, military_access, neutrality, peace_settlement, other
  structureFamily: any, settlement, military, resource, infrastructure, industry-science, diplomatic, landmark
  unitType: any, infantry, armor, air, naval, artillery, garrison
  stat (figure): reputation, intelligence, warWeariness, warResources, stability, and the sheet's own paths such as economy.gdp, military.land, population.total, indices.<name>, and a scenario's own statistics as customStats.<name>
  Money (treasury, revenue, spending, revenueLine, spendingLine, debt, arrears) is in millions of 2026 US dollars, revenue, spending and budget lines per 30 days; loanInterest is a percentage a year. They read the player's own country's books only (the game shows no other's): another country's are none, and so is every one in a shared game, and on a sprite while the newest time skip's events are still being shown (as the Treasury card hides them). A loan taken's kind is market (borrowed from a market), recorded (a loan of the historical record: its years count from its contract) or project (a lender financing projects). A statement made is heard once it is final, taken in by a time skip: until then the player may withdraw it, and one withdrawn is never heard or counted.

EXAMPLE:
// Faith: every country's faith rises in peace and falls in war.
when game start {
  tellAi("Countries with high Faith (this mod's figure) are harder to destabilise.")
}

when turn (time) {
  if atWar(player) {
    changeModStat(player, "Faith", -2)
  } else {
    changeModStat(player, "Faith", 1)
  }
  if modStat(player, "Faith") >= 80 {
    notice("A devout people", "Your people's faith is strong.")
  }
}

when panel button (press) if press.button == "Pray" {
  changeModStat(player, "Faith", 5)
  changeStat(player, "stability", 1)
}

BUDGET: at most 64 scripts, 64 variables, 4000 values and steps in all, nesting 28 deep; texts at most 200 letters; a script runs at most 5000 steps at a time. A program past its budget is refused whole.
```

## Stage programs

```text
LANGUAGE REFERENCE — STAGE PROGRAMS
A SPRITE program runs a mod's sprites on the game's own screen, frame by frame. Each sprite has its own program; in it "myself" is that sprite. x goes right and y up, 0 0 is the middle of the screen, one unit a pixel; a direction is a compass bearing (90 is right). It moves, turns, sizes, shows and hides sprites, changes their costumes and effects, makes copies (cloneMyself, heard as "clone started"), writes text, broadcasts messages, and reads keys (keyDown), the mouse, collisions (touching, touchingColor) and the timer. forever { } and repeat until <condition> { } take one round a frame; wait <number> seconds waits on its own clock. A button or a menu is a sprite: when this sprite clicked { show("Menu") }. The game's own buttons are sprites too, by their names ("Diplomacy button"): they can be moved, hidden, sized, re-dressed, and given scripts; doNormalJob("myself") makes one do what it always does, in a frame the player clicked or pressed a key in (once a frame). The game menu, its button and the Exit Game button are the player's: they cannot be changed, given scripts, pressed or covered. A sprite takes the pointer only where it is opaque: through its see-through parts the player clicks, drags, scrolls and hovers the game under it as if it were not there, and where two mods' sprites lie one over the other the top one is clicked. askAndWait shows its question in a box that names the mod and never takes the keyboard: the player clicks into it to answer. It may read the world but never changes it: sendToGame(text) tells the mod's game side, whose programs may. To put a mod's own page inside one of the game's panels: attachTo("myself", "Country: contents") makes the sprite follow that sprite or game part from the place it has now (it moves with it, is drawn only while it is on the screen, and is cut to its box); scrollWith does the same and also follows the part's scrolling; detach undoes it. 'when sprite appeared (s)' and 'when sprite gone (s)' fire when a sprite, or a game part named in the scripts as a plain text, comes onto the screen or leaves it (s.sprite is its name). sendToMods(text) tells the game's other mods ('when mod message (m)': m.from, m.text). A sprite may be ON THE MAP in place of the screen: goToPlace("myself", lat, lon) (north and east positive), goToCountry, goToRegion, setAltitude("myself", km) (kilometres above the ground). It then pans, zooms and turns with the map, flat or globe; on the globe it is hidden behind the Earth and its altitude lifts it off the ground, so a satellite is: when green flag { goToPlace("myself", 0, 0) setAltitude("myself", 20000) forever { changeLongitude("myself", 2) } }. On the flat map altitude shows nothing. leaveMap puts it back on the screen. 'when map clicked (c)' gives c.lat, c.lon, c.country, c.region (names, "" over the sea). flyTo(lat, lon, zoom) flies the player's view (the script waits), lookAt puts it there at once; a mod moves the view at most twice a second, never while the player is moving the map nor for 4 seconds after the player last touched it, and never cuts off a move the game itself makes (a search's go to). drawLine, drawCircle, paintRegion and paintCountry draw on the map under a name (colours are "#RRGGBB"; a painted region is tinted, never given away); eraseDrawing(name) and eraseAllDrawings rub them out. strike(fromLat, fromLon, toLat, toLon, seconds, colour) flies a strike across the map and the script waits until it lands: what it does there is the mod's own, e.g. sendToGame("hit 48 16") for the mod's game side to answer.

TEXT FORM (a small scripting language with a JavaScript feel; nothing else is accepted):
  // a comment (kept)
  var name = 0            (a number; also "text", true/false, or [] for a list of names)
  profile var name = 0    (achievements only: kept across every game on this device)
  when <trigger words> [<"date">] [(<details>)] [if <condition>] { <steps> }
    e.g. when war ended (war) if war.result == "won" { ... }
         when date reached "1914-06-28" { ... }
    (details) names what the trigger carries: war.result, war.winners. Without it, write trigger.result.
STEPS:
  if <condition> { ... } else if <condition> { ... } else { ... }
  repeat <number> { ... }
  forever { ... }        repeat until <condition> { ... }        wait <number> seconds     (a stage's only: one round a frame)
  wait until <condition>                        wait until <condition> for <number> days
  wait <number> days
  wait for <trigger words> [<"date">] [(<details>)] [if <condition>] [within <number> days] [otherwise { ... }]
  hold <condition> for <number> days [otherwise { ... }]     (if it stops being true, the otherwise block runs and the script ends)
  stop
  name = <value>     name += <number>     name -= <number>     list.add(<text>)     list.clear()
  <action>(<arguments>)                         (the actions are listed below)
VALUES:
  numbers 3 2.5 -4, "text in double quotes", true, false, player (the player's country), none (an empty slot)
  + - * /   == != < <= > >=   and or not   "Spain" in war.losers   x is "won"   x is not "won"   ( )
  details.field    list.has(<text>)    list.size    <value>(<arguments>)  e.g. regionCount(player)
  Arguments are positional, in the order listed below; trailing optional ones may be left out.
RULES:
  Countries, regions, figures and events are written by their NAMES, exactly as listed below, in "quotes". Never invent ids.
  Compare words only with ==, against the exact closed words a trigger or value gives (never by guessing at meaning).
  A variable whose name is not a plain word is written in back quotes: `wars won`. Reserved words: when if else repeat wait until for days within otherwise hold stop var profile and or not in is true false player progress none trigger define.
  (profile var is not allowed here: variables are kept for the game only.)

TRIGGERS (when <words> / wait for <words>), each with its details:
  achievement unlocked — when an achievement is unlocked. Details: achievement (achievement name), global (yes/no)
  mod message — when another mod sends a message. Details: from (text), text (text)
  green flag — when the game opens. Details: none
  theme changed — when the theme changes. Details: none
  frame — every frame. Details: frame (number), seconds (number)
  key pressed — when a key is pressed. Details: key (key name)
  sprite clicked — when a sprite is clicked. Details: sprite (sprite name), x (number), y (number)
  this sprite clicked — when this sprite is clicked. Details: x (number), y (number)
  stage clicked — when the screen is clicked. Details: x (number), y (number)
  message received — when a broadcast is heard. Details: message (text)
  clone started — when a copy starts. Details: sprite (sprite name), original (sprite name)
  sprite appeared — when a sprite appears. Details: sprite (sprite name)
  sprite gone — when a sprite goes away. Details: sprite (sprite name)
  map clicked — when the map is clicked. Details: lat (number), lon (number), country (country), region (region)
  game message — when the game sends a message. Details: text (text)

VALUES (read the world; usable in conditions and arguments):
  date() → text: the date
  year() → number: the year
  daysPlayed() → number: days played
  yearsPlayed() → number: years played
  round() → number: the turn number
  difficulty() → text: the difficulty
  scenarioName() → text: the scenario's name
  sharedGame() → bool: a shared game
  min(a: number, b: number) → number: the smaller of a and b
  max(a: number, b: number) → number: the larger of a and b
  abs(a: number) → number: a without its sign
  roundOff(a: number) → number: a rounded
  length(list: list) → number: how many in list
  item(list: list, index: number) → text: name index of list
  dateAfter(a: date, b: date) → bool: a is after b
  regionCount(country: country) → number: regions held by country
  regionShare(country: country) → number: percent of the map held by country
  regionTotal() → number: regions on the map
  regionRank(country: country) → number: size rank of country
  largestCountry() → text: the largest country
  regionOwner(region: region) → text: holder of region
  ownsRegion(country: country, region: region) → bool: country holds region
  polityExists(country: country) → bool: country exists
  polityCount() → number: number of countries
  stat(country: country, stat: stat name) → number: stat of country
  relation(a: country, b: country) → number: relations between a and b
  relationStatus(a: country, b: country) → text: relationship between a and b
  relationCount(country: country, status: relationStatus name) → number: countries country is status with
  treatyInForce(type: treatyType name, a: country, b: country?) → bool: type in force between a and b
  treatyCount(country: country, type: treatyType name) → number: type treaties of country
  puppetCount(country: country) → number: puppets of country
  overlordOf(country: country) → text: overlord of country
  atWar(a: country, b: country?) → bool: a is at war with b
  warCount(country: country) → number: wars country is fighting
  everAtWar(a: country, b: country) → bool: a has fought b
  warsWon(country: country) → number: wars won by country
  warsLost(country: country) → number: wars lost by country
  unitCount(country: country, unitType: unitType name) → number: unitType units of country
  structureCount(country: country, family: structureFamily name) → number: family structures of country
  spyCount(country: country, status: spyStatus name) → number: status spies of country
  projectCount(country: country, status: projectStatus name) → number: status projects of country
  groupExists(group: group name) → bool: the group group exists
  isGroup(country: country) → bool: country is a group
  groupCount() → number: number of groups
  groupRegions(group: group name) → number: regions controlled by group
  achievementsUnlocked() → number: achievements unlocked
  achievementUnlocked(achievement: achievement name) → bool: the achievement achievement is unlocked
  chance(percent: number) → bool: chance of percent percent
  random(min: number, max: number) → number: a random number from min to max
  join(a: any, b: any) → text: a joined with b
  treasury(country: country) → number: cash in the Treasury of country (millions)
  revenue(country: country) → number: revenue of country per 30 days (millions)
  spending(country: country) → number: ordinary spending of country per 30 days (millions)
  revenueLine(country: country, line: text) → number: the revenue line line of country (millions)
  spendingLine(country: country, line: text) → number: the spending line line of country (millions)
  debt(country: country) → number: what country owes on its loans (millions)
  loanCount(country: country) → number: loans country owes on
  loanInterest(country: country) → number: interest on the loans of country (percent a year)
  arrears(country: country) → number: what country has left unpaid (millions)
  statementCount(country: country) → number: public statements made by country
  spriteX(sprite: sprite name) → number: x of sprite
  spriteY(sprite: sprite name) → number: y of sprite
  spriteSize(sprite: sprite name) → number: size of sprite
  spriteDirection(sprite: sprite name) → number: direction of sprite
  spriteCostume(sprite: sprite name) → text: costume of sprite
  spriteShown(sprite: sprite name) → bool: sprite is shown
  spriteExists(sprite: sprite name) → bool: sprite exists
  touching(sprite: sprite name, other: sprite name) → bool: sprite touches other
  touchingColor(sprite: sprite name, color: text) → bool: sprite touches the colour color
  distanceTo(sprite: sprite name, other: sprite name) → number: distance from sprite to other
  keyDown(key: key name) → bool: key key is held
  mouseX() → number: mouse x
  mouseY() → number: mouse y
  mouseDown() → bool: the mouse is down
  timer() → number: timer
  costumeNumber(sprite: sprite name) → number: costume number of sprite
  volume() → number: the volume
  screenWidth() → number: the screen's width
  screenHeight() → number: the screen's height
  themeColor(colour: themeColor name) → text: the theme's colour colour
  themeName() → text: the theme's name
  attachedTo(sprite: sprite name) → text: what sprite is attached to
  spriteLatitude(sprite: sprite name) → number: latitude of sprite
  spriteLongitude(sprite: sprite name) → number: longitude of sprite
  spriteAltitude(sprite: sprite name) → number: altitude of sprite in km
  onMap(sprite: sprite name) → bool: sprite is on the map
  distanceKm(sprite: sprite name, other: sprite name) → number: km from sprite to other
  mapIsGlobe() → bool: the map is a globe
  mapZoom() → number: the map's zoom
  mapLatitude() → number: latitude the map looks at
  mapLongitude() → number: longitude the map looks at
  mouseLatitude() → number: mouse latitude
  mouseLongitude() → number: mouse longitude
  typedAnswer() → text: what the player typed
  mod(a: number, b: number) → number: a mod b
  power(a: number, b: number) → number: a to the power b
  sqrt(a: number) → number: square root of a
  floor(a: number) → number: a rounded down
  ceiling(a: number) → number: a rounded up
  sin(a: number) → number: sin of a
  cos(a: number) → number: cos of a
  tan(a: number) → number: tan of a
  ln(a: number) → number: ln of a
  letterOf(index: number, text: text) → text: letter index of text
  textLength(text: text) → number: length of text
  textContains(text: text, part: text) → bool: text contains part

ACTIONS (steps written as calls):
  toast("text"): show the message text
  message(text: text): show the message text
  sendToMods(text: text): tell the other mods text
  goTo(sprite: sprite name, x: number, y: number): move sprite to x x y y
  moveBy(sprite: sprite name, x: number, y: number): move sprite by x x y y
  moveSteps(sprite: sprite name, steps: number): move sprite steps steps
  pointIn(sprite: sprite name, direction: number): point sprite in direction direction
  turn(sprite: sprite name, degrees: number): turn sprite by degrees degrees
  pointTowards(sprite: sprite name, other: sprite name): point sprite towards other
  setCostume(sprite: sprite name, costume: costume name): dress sprite in the costume costume
  nextCostume(sprite: sprite name): next costume of sprite
  setSpriteSize(sprite: sprite name, size: number): set the size of sprite to size percent
  changeSpriteSize(sprite: sprite name, by: number): change the size of sprite by by
  show(sprite: sprite name): show sprite
  hide(sprite: sprite name): hide sprite
  goToFront(sprite: sprite name): bring sprite to the front
  say(sprite: sprite name, text: text): sprite says text
  showText(label: text, text: text, x: number, y: number): write text as label at x x y y
  hideText(label: text): rub out label
  broadcast(message: text): broadcast message
  cloneSprite(sprite: sprite name, name: text): copy sprite as name
  deleteSprite(sprite: sprite name): take away the copy sprite
  resetTimer(): reset the timer
  setX(sprite: sprite name, x: number): set x of sprite to x
  setY(sprite: sprite name, y: number): set y of sprite to y
  changeX(sprite: sprite name, by: number): change x of sprite by by
  changeY(sprite: sprite name, by: number): change y of sprite by by
  goToSprite(sprite: sprite name, other: sprite name): move sprite to other
  glide(sprite: sprite name, seconds: number, x: number, y: number): glide sprite for seconds seconds to x x y y [the script waits for the answer]
  bounceOnEdge(sprite: sprite name): if sprite is on the edge, bounce
  setRotationStyle(sprite: sprite name, style: rotationStyle name): set how sprite turns to style
  sayFor(sprite: sprite name, text: text, seconds: number): sprite says text for seconds seconds [the script waits for the answer]
  setEffect(sprite: sprite name, effect: effect name, to: number): set the effect effect of sprite to to
  changeEffect(sprite: sprite name, effect: effect name, by: number): change the effect effect of sprite by by
  clearEffects(sprite: sprite name): clear the effects of sprite
  setColor(sprite: sprite name, colour: text): set the colour of sprite to colour
  clearColor(sprite: sprite name): clear the colour of sprite
  attachTo(sprite: sprite name, to: sprite name): attach sprite to to
  scrollWith(sprite: sprite name, to: sprite name): attach sprite to to and scroll with it
  detach(sprite: sprite name): detach sprite
  goToBack(sprite: sprite name): send sprite to the back
  changeLayer(sprite: sprite name, by: number): move sprite forward by layers
  cloneMyself(): make a copy of myself
  broadcastAndWait(message: text): broadcast message and wait [the script waits for the answer]
  askAndWait(question: text): ask question and wait [the script waits for the answer]
  stopAll(): stop every script
  stopOtherScripts(): stop this sprite's other scripts
  playSound(sound: sound name): start the sound sound
  playSoundUntilDone(sound: sound name): play the sound sound until it ends [the script waits for the answer]
  stopAllSounds(): stop every sound
  setVolume(to: number): set the volume to to percent
  changeVolume(by: number): change the volume by by
  goToPlace(sprite: sprite name, lat: number, lon: number): put sprite on the map at latitude lat longitude lon
  setAltitude(sprite: sprite name, km: number): set the altitude of sprite to km km
  changeLongitude(sprite: sprite name, by: number): change the longitude of sprite by by
  changeLatitude(sprite: sprite name, by: number): change the latitude of sprite by by
  goToCountry(sprite: sprite name, country: country): put sprite on the map at country
  goToRegion(sprite: sprite name, region: region): put sprite on the map at the region region
  leaveMap(sprite: sprite name): take sprite off the map
  pointTowardsPlace(sprite: sprite name, lat: number, lon: number): point sprite towards latitude lat longitude lon
  flyTo(lat: number, lon: number, zoom: number): fly the map to latitude lat longitude lon zoom zoom [the script waits for the answer]
  lookAt(lat: number, lon: number): look at latitude lat longitude lon
  drawLine(name: text, lat1: number, lon1: number, lat2: number, lon2: number, colour: text, width: number): draw the line name from latitude lat1 longitude lon1 to latitude lat2 longitude lon2 in colour width width
  drawCircle(name: text, lat: number, lon: number, km: number, colour: text): draw the circle name at latitude lat longitude lon of km km in colour
  paintRegion(region: region, colour: text): paint the region region colour
  paintCountry(country: country, colour: text): paint country colour
  eraseDrawing(name: text): rub out the drawing name
  eraseAllDrawings(): rub out every drawing
  strike(fromLat: number, fromLon: number, toLat: number, toLon: number, seconds: number, colour: text): fly a strike from latitude fromLat longitude fromLon to latitude toLat longitude toLon in seconds seconds in colour [the script waits for the answer]
  doNormalJob(sprite: sprite name): sprite does its normal job
  sendToGame(text: text): tell the game text

CLOSED WORDS (compare details and pass arguments with exactly these):
  warResult: won, lost, draw, none
  playerRole: attacker, defender, none
  treatyEnd: ended, expired, suspended
  polityEnd: dissolved, landless
  puppetStatus: installed, released, annexed, revolted
  puppetKind: protectorate, satellite, client
  spyChange: deployed, discovered, turned, exposed, recalled, dead
  spyStatus: any, active, discovered, turned, exposed, recalled, dead
  treatyAnswer: signed, declined, withdrawn, lapsed
  peaceAnswer: accepted, declined, lapsed
  relationStatus: any, friendly, cordial, neutral, cautious, strained, hostile, rival, unknown
  projectStatus: any, open, complete, failed, cancelled, planning, active, stalled, paused
  eventImportance: minor, major
  statementAudience: domestic, foreign-public, worldwide, institution
  strikeHits: armies, fleets, both
  loanKind: market, recorded, project
  treatyType: any, alliance, mutual_defense, guarantee, non_aggression, friendship_consultation, trade_economic, military_cooperation, military_access, neutrality, peace_settlement, other
  structureFamily: any, settlement, military, resource, infrastructure, industry-science, diplomatic, landmark
  unitType: any, infantry, armor, air, naval, artillery, garrison
  stat (figure): reputation, intelligence, warWeariness, warResources, stability, and the sheet's own paths such as economy.gdp, military.land, population.total, indices.<name>, and a scenario's own statistics as customStats.<name>
  Money (treasury, revenue, spending, revenueLine, spendingLine, debt, arrears) is in millions of 2026 US dollars, revenue, spending and budget lines per 30 days; loanInterest is a percentage a year. They read the player's own country's books only (the game shows no other's): another country's are none, and so is every one in a shared game, and on a sprite while the newest time skip's events are still being shown (as the Treasury card hides them). A loan taken's kind is market (borrowed from a market), recorded (a loan of the historical record: its years count from its contract) or project (a lender financing projects). A statement made is heard once it is final, taken in by a time skip: until then the player may withdraw it, and one withdrawn is never heard or counted.

EXAMPLE:
// A button of the mod's own: clicked, it opens or closes a menu (another sprite).
var open = false

when green flag {
  hide("Menu")
}

when this sprite clicked {
  if open {
    hide("Menu")
    open = false
  } else {
    show("Menu")
    goToFront("Menu")
    open = true
  }
}

BUDGET: at most 128 scripts, 128 variables, 8000 values and steps in all, nesting 28 deep; texts at most 200 letters; a script runs at most 20000 steps at a time. A program past its budget is refused whole.
```
