/*! Open Historia — what each update brings, as the notice behind the vault door tells it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "because the vault door only appears after updates by default now, behind it
// there should be a notice pupup thing announcing the new update and what it
// adds (for minor updates it can be very bland, for major updates it must be
// beautiful, complex and decorated)"; "it should also be custom themed for
// each major update. make it easy to add a custom detailed update thing (and
// animated at times) so its not a hassel to add in the future"; "not every
// update will be in the war theme, there will be a very complex variety. make
// it so it also supports multiple update banners that you can click next
// arrows to see the others if multiple major things are done at once" (the
// owner, 2026-10-15).
//
// EVERY CHANGE PLAYERS WILL NOTICE SHIPS WITH ITS NOTICE HERE, written by
// whoever makes it, unprompted (AGENTS.md; the full guide, with examples:
// docs/update-notices.md).
//
// HOW TO ADD AN UPDATE'S NOTICE
//
//   1. Put an update at the TOP of NEW_UPDATES below (newest first), with an `id`
//      that is new and never reused. A device is shown each update once
//      (updateNotices.js); one that missed several is shown all it missed.
//   2. Give it one BANNER or several: several are paged with arrows (one for
//      each big thing the update does). A banner is the words of one page.
//   3. A MINOR update's banner: a title and a few `items`. It is shown as a
//      plain card (UpdateNotice.jsx MinorBanner); nothing else is needed.
//   4. A MAJOR update's banner: a title, a `lead`, `sections` of items. With no
//      `theme` it is shown in the decorated default (DefaultBanner), coloured
//      by its `palette`. With a `theme`, by that theme's own component: copy
//      themes/ThemeTemplate.jsx to themes/<Name>.jsx, name it in
//      themes/index.js with its chrome (how the arrows, markers, Skip and the
//      button between its pages look), and build it from the kit
//      (updateKit.jsx). A theme may
//      draw several kinds of page, told apart by the banner's `scene`. A theme
//      is loaded only when one of its banners is shown.
//   5. To look at it while making it, open the game with
//      ?updateNotice=<the update's id> (or ?updateNotice=latest): it is shown
//      at once, door or no door, and not remembered as seen.
//
// The words are the player's: plain, and what the update does for them. They
// go into the interface catalog with every other string (public/lang).
//
//   update   { id, kind: "major" | "minor", date: "YYYY-MM-DD", channel?: "alpha" | "beta", banners: [banner] }
//   banner   { title, subtitle?, lead?, theme?, scene?,
//              palette?: { accent, ink, soft, ground, card, buttonInk },
//              items?: [text],                          (a minor update's lines)
//              sections?: [{ heading, icon, items: [text] }],
//              button? }                                (on the last banner: closes)
// `icon` is one of updateKit.jsx ICONS.

import { PAST_UPDATES } from "./notesPast.js";
import { RELEASES } from "./notesReleases.js";

// The updates since the notice existed, newest first (new ones at the top); with the past (notesPast.js) they
// make UPDATES, newest first by date.
const NEW_UPDATES = [
  {
    id: "2027-01-treasury",
    kind: "minor",
    date: "2027-01-01",
    channel: "beta",
    banners: [{
      title: "Treasury in 30 days",
      items: [
        "See when borrowing will start and how a budget change affects cash.",
        "Investment income and returned capital now appear separately, even across a long skip.",
        "Projects funded from the surplus can use investment profits on the day they arrive.",
        "Your selected currency applies as soon as the game opens.",
      ],
    }],
  },
  {
    id: "2027-01-desktop-beta",
    kind: "minor",
    date: "2027-01-01",
    channel: "beta",
    banners: [{
      title: "Desktop beta",
      items: [
        "The installer and game window now show the name Open Historia Beta.",
        "On Windows, setup checks the copy in the selected folder.",
        "If that copy is running, save your game, close it and choose Retry.",
        "Windows setup remembers your privacy choices when you go back or reinstall.",
        "Country and Institutions now show the same membership types and roles.",
        "If Windows dictation is missing, voice input switches to the fallback.",
      ],
    }],
  },
  {
    id: "2027-01-reserve-offers",
    kind: "minor",
    date: "2027-01-01",
    channel: "beta",
    banners: [{
      title: "Buy extra supplies",
      items: [
        "Check today's supply and see who will deliver each part of your order.",
        "Buy the remaining supply even when it covers less than a week.",
        "Each sale now reduces what other buyers can order from that supplier today.",
      ],
    }],
  },
  {
    id: "2027-01-stored-supplies",
    kind: "minor",
    date: "2027-01-01",
    channel: "beta",
    banners: [{
      title: "Strategic reserves",
      items: [
        "Open Construction and select a reserve to protect it.",
        "Check stored energy in TWh and see when supplies may run out.",
        "Changes in demand now affect days of cover without changing the amount in storage.",
      ],
    }],
  },
  {
    id: "2027-01-workforce",
    kind: "major",
    date: "2027-01-01",
    channel: "beta",
    banners: [{
      theme: "machineShop",
      title: "The factory floor",
      lead: "Modernise a full region or move workers to the orders you need most.",
      sections: [
        { heading: "Industrial map", icon: "map", items: [
          "Click a region to modernise one. Shift-click for all.",
          "Each upgrade raises output by 20% without extra slots or workers.",
        ] },
        { heading: "Factory staffing", icon: "people", items: [
          "In Economy settings, open Workforce and set priorities from 1 to 10.",
          "Branches with higher priority receive more workers on the next shift.",
        ] },
        { heading: "Economic cycle", icon: "book", items: [
          "Track eight quarters of growth and recession in Country.",
          "See the forecast in Economy settings under Domestic market.",
        ] },
        { heading: "Factory deliveries", icon: "ship", items: [
          "Compare costs and deliveries for the next 30 days before saving.",
          "Resetting one tab now keeps your edits on the others.",
        ] },
      ],
    }],
  },
  {
    id: "2027-01-order-review",
    kind: "minor",
    date: "2027-01-01",
    channel: "beta",
    banners: [{
      title: "Automatic actions",
      items: [
        "Search orders and select which ones to retry. Check the maximum number of paid requests before you confirm.",
        "Unselected orders stay in the queue.",
        "Orders now recognise local and renamed regions on the map.",
        "Add the country in parentheses to distinguish regions with the same name.",
      ],
    }],
  },
  {
    id: "2027-01-regional-resources",
    kind: "major",
    date: "2027-01-01",
    channel: "beta",
    banners: [{
      theme: "resources",
      title: "Resource map",
      lead: "Open the map from Trade or Construction to see where your factories get their supplies.",
      sections: [
        { heading: "Estimated annual output", icon: "map", items: [
          "Choose a resource and click a region to see its share of national production.",
          "Jump to your main supplier or the largest producer.",
        ] },
        { heading: "If deliveries stop", icon: "gear", items: [
          "Preview the effect on prices, imports and factory output.",
          "Switch countries to compare costs without changing your orders.",
        ] },
        { heading: "Automatic actions", icon: "note", items: [
          "Reopen your campaign on this device without losing reports ready for midnight.",
          "The order counter now distinguishes orders you can recheck from those that need a time skip.",
        ] },
      ],
    }],
  },
  {
    id: "2027-01-construction-trade",
    kind: "major",
    date: "2027-01-01",
    channel: "beta",
    banners: [{
      theme: "freight",
      title: "Construction",
      lead: "Open Construction and Investments beside Projects.",
      sections: [
        { heading: "Industrial map", icon: "map", items: [
          "Click anywhere in a region to build one. Shift-click to fill free slots.",
          "Up to 12 civilian factories per region and building type.",
        ] },
        { heading: "Factory construction", icon: "gear", items: [
          "Higher corporate taxes leave fewer factories for construction.",
          "Check each progress bar for costs, delays and the finish date.",
        ] },
      ],
    }, {
      theme: "freight",
      scene: "harbour",
      title: "Trade",
      lead: "Open Trade beside Rostra to choose suppliers and set export limits.",
      sections: [
        { heading: "Factory inputs", icon: "ship", items: [
          "Local resources and imports determine how fast factories work.",
          "Order aircraft from military factories and ships from dockyards.",
        ] },
        { heading: "Automatic actions", icon: "people", items: [
          "Recheck pending orders without skipping time.",
          "Review front orders before any divisions move.",
        ] },
      ],
    }],
  },
  {
    id: "2027-01-war-reactions",
    kind: "major",
    date: "2027-01-01",
    channel: "beta",
    banners: [{
      theme: "assembly",
      title: "International response",
      lead: "See who might impose sanctions before you declare war.",
      sections: [
        { heading: "Diplomacy", icon: "flag", items: [
          "Democracies can sanction the aggressor or call for restraint when trade is at stake.",
          "Governments review their decisions every 90 days.",
        ] },
        { heading: "Resources", icon: "ship", items: [
          "Search by country to see who kept trade open and why.",
          "Track cancelled orders and the cost of finding new buyers.",
        ] },
      ],
    }, {
      theme: "assembly",
      scene: "industry",
      title: "Building in puppet states",
      lead: "Choose a puppet state on the industrial map to build factories and dockyards there.",
      sections: [
        { heading: "Industrial map", icon: "map", items: [
          "Search by country or region. Both governments share the same building slots.",
          "Click to build one. Shift-click to fill free slots.",
        ] },
        { heading: "Factory construction", icon: "gear", items: [
          "You supply the labour and funds. The host gains the production capacity and GDP.",
          "Construction requires full control. Paid work is kept.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-orders-and-borders",
    kind: "major",
    date: "2026-12-31",
    channel: "beta",
    banners: [{
      theme: "exchange",
      title: "Markets and investment",
      lead: "Countries buy what they lack from suppliers with a surplus.",
      sections: [
        { heading: "Resource market", icon: "ship", items: [
          "Compare energy output, consumption, prices and sales.",
          "Sanctions interrupt deliveries. Reserves can cover the gap.",
        ] },
        { heading: "Investments", icon: "book", items: [
          "Invest at home or negotiate ownership and taxes abroad.",
          "Fill free building slots with Shift-click.",
          "The central bank can adjust rates by more than two points per quarter.",
        ] },
      ],
    }, {
      theme: "exchange",
      scene: "chart",
      title: "Orders and borders",
      lead: "Check your next orders and see what each side has captured.",
      sections: [
        { heading: "War room", icon: "plane", items: [
          "Queue an Advisor suggestion with one click.",
          "Search wings by base or mission and check their range.",
          "Draw fronts on allied ground with permission to attack from there.",
          "Losses now reflect how many troops are actually fighting.",
        ] },
        { heading: "World map", icon: "map", items: [
          "Set the terms of peace on the map. War sanctions end with the war.",
          "Troops in transit no longer claim land when you reload.",
          "Country names stay on land as borders change.",
          "The editor keeps unfinished tags when you switch regions.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-conference",
    kind: "major",
    date: "2026-12-31",
    channel: "beta",
    banners: [{
      theme: "conference",
      title: "Peace conference",
      lead: "After a coalition victory, set terms for each defeated country.",
      sections: [
        { heading: "Regions to transfer", icon: "map", items: [
          "Choose regions on the map and see their factories and dockyards.",
          "Find regions by their original name or a translation in your language.",
          "Open a city from Search to see its region.",
          "Each selected region goes to the power that controls it. The rest go back.",
        ] },
        { heading: "Peace treaty", icon: "book", items: [
          "In peace talks, trade regions and compare the factories each side gains or loses.",
          "Sign one treaty and leave the others for later.",
          "Read all the signed treaties in the war report.",
          "Fixed frozen budgets when a country kept only part of a region.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-armistice",
    kind: "major",
    date: "2026-12-31",
    channel: "beta",
    banners: [{
      theme: "armistice",
      title: "At the negotiating table",
      lead: "Offer a ceasefire for up to a year or negotiate a lasting peace.",
      sections: [
        { heading: "Ceasefire", icon: "flag", items: [
          "Choose the number of days. Both sides hold their positions.",
          "Check the date fighting can resume in the chat or the Country panel.",
        ] },
        { heading: "Peace treaty", icon: "people", items: [
          "See how much land each side has lost and what reparations could cost.",
          "Choose regions to exchange and preview the new borders.",
          "Withdraw an offer or ask for a decision if the reply leaves it open.",
        ] },
        { heading: "Victory", icon: "book", items: [
          "If you conquer a country on your own, set peace terms in the war report.",
          "Full annexation combines both economies, treasuries and public debts.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-industry-map",
    kind: "major",
    date: "2026-12-30",
    channel: "beta",
    banners: [{
      theme: "industrialRegions",
      title: "Industry on the map",
      lead: "Open Production to choose where to build factories and dockyards.",
      sections: [
        { heading: "Economy", icon: "map", items: [
          "Each region has limited space. Dockyards need a coast.",
          "Occupation shifts part of a region’s output to the occupier and affects GDP.",
        ] },
        { heading: "Diplomacy", icon: "flag", items: [
          "Governments weigh your terms against their losses, supplies and the latest fighting.",
          "A country may make concessions to survive or refuse a pause while it has the advantage.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-factories",
    kind: "major",
    date: "2026-12-30",
    channel: "beta",
    banners: [{
      theme: "factories",
      title: "Factories and dockyards",
      lead: "Open Production in the Country panel to plan construction and equip your forces.",
      sections: [
        { heading: "Production queue", icon: "gear", items: [
          "Civilian factories build new plants and dockyards.",
          "Set priorities and check delivery dates, material use and daily costs.",
        ] },
        { heading: "Armed forces", icon: "plane", items: [
          "Military factories equip divisions, replace losses and build aircraft.",
          "Order ships at a port and follow their progress in the War Room.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-workforce",
    kind: "major",
    date: "2026-12-30",
    channel: "beta",
    banners: [{
      theme: "workforce",
      title: "Workforce and strategic reserves",
      lead: "Set hiring priorities and decide who moves your reserves.",
      sections: [
        { heading: "Workforce", icon: "people", items: [
          "See civilian jobs, unemployment and army service in Economy.",
          "Compare food, industry and tax forecasts before workers change sectors.",
          "New loans start costing interest the next day, even during time skips.",
        ] },
        { heading: "Nuclear arsenal", icon: "map", items: [
          "Choose air, land or sea and select a region on the map.",
          "The commander can move reserves. Each strike needs your approval.",
        ] },
        { heading: "Reports", icon: "book", items: [
          "The staff counts units already under orders.",
          "Read staff replies when you return to the War Room.",
          "Open a news story from the headline under the clock.",
          "The advisor distinguishes cash movements from forecasts.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-crisis-diplomacy",
    kind: "major",
    date: "2026-12-30",
    channel: "beta",
    banners: [{
      theme: "relief",
      title: "Nuclear policy and crisis relief",
      lead: "Nuclear powers start with different reserves in 2016.",
      sections: [
        { heading: "Nuclear arsenal", icon: "map", items: [
          "Manage air, land and sea reserves and their costs in the War Room.",
          "Choose a region on the map. A nuclear strike requires air control, a flight and your confirmation.",
        ] },
        { heading: "Diplomacy", icon: "flag", items: [
          "Agree on six months of mutual restraint in the War Room.",
          "A crisis can trigger sanctions. Affected countries can fund emergency aid.",
        ] },
        { heading: "Army", icon: "people", items: [
          "Divisions spend less time waiting for the next day’s movement.",
          "Training and research projects now recognise existing military ratings.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-clock-queue",
    kind: "minor",
    date: "2026-12-30",
    channel: "beta",
    banners: [{
      title: "Orders in continuous time",
      items: [
        "Queued orders resume automatically after reset.",
        "Check the reset time or confirm an earlier run in Actions.",
        "Unsent orders are now separate from failed requests.",
        "Modern divisions advance faster across undefended ground.",
      ],
    }],
  },
  {
    id: "2026-12-reserves",
    kind: "major",
    date: "2026-12-30",
    channel: "beta",
    banners: [{
      theme: "reserves",
      title: "Reserves and recovery",
      lead: "Choose a country and set the difficulty before you start.",
      sections: [
        { heading: "Call up", icon: "people", items: [
          "Check your reserves and losses on both sides.",
          "Occupation and earlier losses limit recruitment.",
        ] },
        { heading: "Command", icon: "flag", items: [
          "Commanders rotate tired divisions and react to encirclement.",
          "A late reply can no longer end a different war.",
        ] },
        { heading: "Nuclear deterrence", icon: "book", items: [
          "Review the consequences of escalation or disarmament.",
          "Fund repairs to restore damaged industry.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-command-map",
    kind: "major",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      theme: "patrols",
      title: "Borders and patrols",
      lead: "See who controls the skies and seas, then send reinforcements where they are needed.",
      sections: [
        { heading: "Air and sea", icon: "plane", items: [
          "Compare control across whole seas, countries or states.",
          "Flashing zones warn of fighting and weak cover.",
        ] },
        { heading: "Army orders", icon: "map", items: [
          "Choose an army for new divisions or keep them in reserve.",
          "Give the chief of staff a country name to plan an advance.",
        ] },
        { heading: "Diplomacy", icon: "flag", items: [
          "Neighbours can ask about troop movements and respond to declarations of war.",
          "Only you can authorize peace, even on autopilot.",
          "Preview a new flag and map color with your Advisor.",
        ] },
      ],
    }],
  },
  {
    id: "2026-12-peace-budgets",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Budgets after peace",
      items: [
        "Modern Day keeps national budgets running after verified border changes.",
        "Reparations move between treasuries from the day after peace.",
        "Your budget shows payments and arrears separately.",
        "Automatic project limits follow the surplus after reparations.",
        "You can set sanctions during a war and preview their effect when trade resumes.",
        "Hover over public debt for shortcuts or set automatic payments. A countdown gives you a year to avert default.",
      ],
    }],
  },
  {
    id: "2026-12-diplomatic-calendar",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Decisions between turns",
      items: [
        "Peace offers and calls to arms now pause the clock.",
        "Joining or ending a war updates trade and the news immediately.",
        "Intelligence missions and organization deadlines now follow the calendar.",
        "Shortages affect military readiness. Security spending affects intelligence.",
        "Army orders confirmed through the Advisor leave naval and air command unchanged.",
        "Modern Day now rates each country’s power at the start.",
      ],
    }],
  },
  {
    id: "2026-12-peace-borders",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Borders after peace",
      items: [
        "When both sides keep their ground, divided regions keep the agreed border.",
        "Updating the regional records no longer announces another capture.",
        "The economy no longer treats land kept by agreement as occupied.",
      ],
    }],
  },
  {
    id: "2026-12-cabinet",
    kind: "major",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      theme: "cabinet",
      title: "Budget, command and world news",
      lead: "Follow events abroad while the clock runs. Open the news archive to choose a month or a quarter of detailed reports.",
      sections: [
        {
          heading: "Domestic market",
          icon: "gear",
          items: [
            "Compare wages, taxes and spending before the next quarterly review. Military costs are under Spending.",
            "Projects can follow the daily surplus. Removing a limit lets work resume.",
            "Right-click public debt to repay $1 billion. Hold Shift to repay up to $100 billion.",
          ],
        },
        {
          heading: "Front lines",
          icon: "map",
          items: [
            "A country front follows the ground you hold. A line you draw stays in place.",
            "Enemy occupation limits call-ups and replacements. Existing divisions stay in service.",
            "With Offensive line, click an opponent to advance across the country or drag with the right button to draw a goal.",
          ],
        },
        {
          heading: "Command",
          icon: "flag",
          items: [
            "Hand over command to replace your orders. A manual order takes back just that service.",
            "In Cheats, edit strength, supply, fatigue and fortifications for an entire army at once.",
          ],
        },
      ],
    }],
  },
  {
    id: "2026-12-central-bank",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Economy and events",
      items: [
        "Open Country → Economy → Policy rate to adjust the rate or let the bank manage it.",
        "Check the cost of borrowing and the forecast for inflation, growth and unemployment before you confirm.",
        "Open Projects next to Central bank to set a 30-day spending limit. There is no limit by default.",
        "Expand the daily balance to see project payments, borrowing and the last treasury settlement.",
        "Surplus domestic production now fills strategic reserves automatically.",
        "Find action results in Events. Only you can read your private reports.",
      ],
    }],
  },
  {
    id: "2026-12-industry",
    kind: "major",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      theme: "industry",
      title: "Industry and continuous time",
      lead: "Run orders while the clock advances. Plan up to four expansions in Country → Production and track them in Projects.",
      sections: [
        {
          heading: "Automatic actions",
          icon: "note",
          items: [
            "Review older orders in Actions. New orders run in the background, with results in your news at midnight.",
            "Orders that need a time skip stay marked in the list.",
          ],
        },
        {
          heading: "Construction queue",
          icon: "gear",
          items: [
            "Start work in Economy → Resources. Pay daily for 90 days. Reorder or cancel waiting projects in Production.",
            "Open public debt in Economy to repay it early.",
          ],
        },
        {
          heading: "Strategic reserves",
          icon: "ship",
          items: [
            "Stock up before a crisis. Reserves can automatically cover shortages.",
            "Shortages of energy or metals slow industrial production.",
          ],
        },
      ],
    }],
  },
  {
    id: "2026-12-staff",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Chief of staff",
      items: [
        "Expand domestic production in Country → Production. Track funded expansions in Projects.",
        "Give joint orders in your own words. New divisions follow their army’s last active order.",
        "Agreements reached in private chats can now take effect or enter the action queue.",
      ],
    }],
  },
  {
    id: "2026-12-resources",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Resources and trade",
      items: [
        "Manage taxes and spending. Review the impact on the treasury and military readiness before confirming.",
        "Impose or lift sanctions from a country’s card. Review their effect on both economies first.",
        "War halts all deliveries between opposing sides. Other suppliers can still trade.",
        "Read full reports from abroad as time passes. Search past events by country.",
        "Create and edit armies in Cheats. Reassign divisions without clearing their orders.",
        "Fixed false stall warnings and attacks continuing after peace.",
      ],
    }],
  },
  {
    id: "2026-12-country-finance",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Country",
      items: [
        "The Country panel keeps economic edits and shows daily cash flow and debt costs.",
        "Deficits use cash first, then add to debt. Interest can lead to default and restructuring.",
        "Borrowing costs are reviewed each quarter.",
        "Open a country on the map or in the Country panel to start a chat, propose a deal or negotiate peace. The Declare war button has moved from chat to the country details.",
        "Language selection now shows flags and the game includes a Danish interface.",
      ],
    }],
  },
  {
    id: "2026-12-monthly-command",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "War Room",
      items: [
        "Draw an offensive line to preview each division’s route before starting. Clear orders to reassign selected divisions.",
        "Divisions abroad can return to a home front after peace.",
        "The chief of staff can prepare joint orders for the army, fleets and air force. Review them together or choose which ones to issue.",
      ],
    }, {
      title: "World news",
      items: [
        "At normal speed, a day takes 60 seconds. Press Space to pause or resume.",
        "Schedule world events one or three months ahead. Their effects appear on the day they happen.",
        "Modern Day now starts with economic data, political groups and a treasury for every country.",
        "The Country panel counts down to the next daily update.",
        "Peace offers now show additional terms in your language where available.",
      ],
    }],
  },
  {
    id: "2026-12-hourly-front",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Front lines and coverage",
      items: [
        "Naval and air coverage now shows strong areas in green and weak areas in red.",
        "Advances update each hour without replaying earlier days at midnight.",
        "Fixed offensive lines staying unavailable during active fighting.",
        "Modern Day starts with debt, budget balance, stability and reputation for every country.",
      ],
    }],
  },
  {
    id: "2026-12-fronts-and-coverage",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "War Room",
      items: [
        "Click a country or draw a front to position selected divisions. Draw an offensive line and start when ready.",
        "Armies can take new divisions automatically. Generals adjust plans to available forces and supplies.",
        "View naval and air coverage on the map. Warning markers show where troops need support.",
      ],
    }, {
      title: "World news",
      items: [
        "Continuous time now reports battles, agreements and economic changes in the news feed.",
        "Open the news feed beside the clock.",
        "Modern Day economies update daily as wars, blockades and trade affect them.",
      ],
    }],
  },
  {
    id: "2026-12-clock-letters",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Advisor letters",
      items: [
        "The Advisor can send letters even when the clock advances while a reply is being prepared.",
        "Letters to one or more countries use the date they are sent.",
      ],
    }],
  },
  {
    id: "2026-12-army-dock",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Army bar",
      items: [
        "Select armies or form new ones directly on the map.",
        "Draw an offensive line to spread advancing divisions along it.",
        "Each army keeps its front plan when you reopen the War Room.",
      ],
    }],
  },
  {
    id: "2026-12-front-lines",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Front line",
      items: [
        "Drag a front line across your own territory.",
        "Draw from the front line into enemy territory.",
        "After peace or a ceasefire, attacks stop and withdrawals continue.",
      ],
    }],
  },
  {
    id: "2026-12-border-plans",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [{
      title: "Border plan",
      items: [
        "In single player, open Border plan in the War Room.",
        "Select a neighbour to line up available divisions along the border.",
        "Draw an arrow to preview the advance. Troops move only after confirmation.",
        "Ask the Advisor to prepare a border plan, then review it in the War Room.",
      ],
    }],
  },
  {
    id: "2026-12-continuous-time",
    kind: "major",
    date: "2026-12-29",
    channel: "beta",
    banners: [
      {
        theme: "continuousTime",
        title: "Continuous time",
        lead: "Stay on the map and keep chatting while your troops move.",
        sections: [
          {
            heading: "On the map",
            icon: "map",
            items: [
              "In a single-player game, open the time panel and turn on Continuous time.",
              "Use a time skip to resolve queued actions. The clock leaves them in the queue.",
            ],
          },
          {
            heading: "Speed",
            icon: "gear",
            items: [
              "Each game loads paused. Choose 1×, 2×, 3× or 4×.",
              "Use the pause button or press Space to pause or resume.",
            ],
          },
        ],
      },
    ],
  },
  {
    id: "2026-12-peace-counteroffers",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [
      {
        title: "Negotiating peace",
        items: [
          "Reply to a peace offer with terms of your own.",
          "Compare both sets of terms before you send yours.",
          "A counteroffer keeps talks open without ending the war.",
        ],
      },
    ],
  },
  {
    id: "2026-12-cheat-country-search",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [
      {
        title: "Country search in Cheats",
        items: [
          "Type part of a country’s name in your language to filter the list.",
          "Flags appear beside country names.",
          "Use ↑ and ↓ to browse, Enter to select and Esc to close the list.",
        ],
      },
    ],
  },
  {
    id: "2026-12-peace-initiative",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [
      {
        title: "Peace offers in diplomatic chat",
        items: [
          "A country losing a war can now approach you first with its own peace terms.",
          "You decide whether to accept or decline.",
          "Pending offers won’t be sent again.",
        ],
      },
    ],
  },
  {
    id: "2026-12-peace-pressure",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [
      {
        title: "Peace talks under pressure",
        items: [
          "After major territorial losses, governments are more willing to negotiate peace along current borders.",
          "They can suggest milder terms instead of rejecting an offer.",
          "Opening talks does not trigger an automatic surrender.",
        ],
      },
    ],
  },
  {
    id: "2026-12-country-flags",
    kind: "minor",
    date: "2026-12-29",
    channel: "beta",
    banners: [
      {
        title: "Flags for every Modern Day country",
        items: [
          "Restored six missing flags, including Transnistria's.",
          "Northern Cyprus now shows the correct flag in new and saved games.",
        ],
      },
    ],
  },
  {
    id: "2026-12-subject-orders",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Orders to join a war",
      items: [
        "Bring a puppet state or protectorate into your war from its private chat.",
        "Type “Join the war” in chat. If there are several wars, name the opponent or choose from the list.",
        "Client states and other players still decide for themselves.",
      ],
    }],
  },
  {
    id: "2026-12-opening-economy",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "The world economy at a glance",
      items: [
        "Modern Day starts with GDP and GDP per capita for all 202 countries.",
        "Search the rankings or jump to your country to compare growth, inflation and unemployment.",
        "You can read starting figures offline and request the rest when you need them.",
      ],
    }],
  },
  {
    id: "2026-12-domestic-economy",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Economy and society",
      items: [
        "In single player, open Politics to see GDP growth, inflation and unemployment for your country.",
        "Compare figures with the previous reading and see which ones put pressure on society.",
        "Ask advisor prepares a question with the figures. You can edit it before sending.",
      ],
    }],
  },
  {
    id: "2026-12-advisor-delivery",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Advisor orders and letters",
      items: [
        "The Advisor waits for a busy turn before applying decisions.",
        "When the turn changes, review the orders and unsent letters before confirming them.",
        "The report now separates completed and unfinished tasks.",
      ],
    }],
  },
  {
    id: "2026-12-army-tools",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Army orders and the division editor",
      items: [
        "The Advisor now sees your War Room totals, current orders and available reserve.",
        "Check which divisions an order affects before confirming it in the Advisor chat.",
        "Air placement cards show the request status and let you withdraw pending requests.",
        "In single player, open Cheats to edit divisions. Saving a cheat disables achievements for that game.",
      ],
    }],
  },
  {
    id: "2026-12-diplomatic-replies",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Replies to diplomatic letters",
      items: [
        "When the Advisor sends an ordinary letter, it now asks the recipient for a reply.",
        "In single player, you can close the chat or switch to another country while you wait.",
        "For an older unanswered letter, choose Request reply without sending the letter again.",
      ],
    }],
  },
  {
    id: "2026-12-advisor-repeats",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Reviewing repeated actions",
      items: [
        "The Advisor checks the queue and recent turns before suggesting new actions.",
        "Repeated actions show whether they were already queued or processed.",
        "Choose Ask for new options to prepare a follow-up you can edit before sending.",
      ],
    }],
  },
  {
    id: "2026-12-advisor-diplomacy",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Your Advisor and the Intelligence desk",
      items: [
        "Ask your chief Advisor about members, invitations and votes in an organization.",
        "Review a membership request or a reply to an invitation before confirming it.",
        "In single player, review Intelligence orders in the Advisor chat and confirm each one separately.",
      ],
    }],
  },
  {
    id: "2026-12-modern-alliances",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Alliances on the world map",
      items: [
        "Modern Day starts with military alliances, defence agreements and international organizations.",
        "Open an organization and choose Show on the map to see its members.",
        "The map now shows military cooperation separately from alliances.",
        "Ask your chief Advisor to draft a new organization and review the invitations before sending them.",
      ],
    }],
  },
  {
    id: "2026-12-country-search",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Multilingual country search",
      items: [
        "Search for a country in another language without changing your interface language.",
        "Try the first few letters in diplomacy, intelligence or the country picker.",
        "The same names also work on the map and in Rostra.",
      ],
    }],
  },
  {
    id: "2026-12-advisor-project-stats",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Project benefits in Advisor drafts",
      items: [
        "The Advisor now sees your country’s current figures when drafting a project.",
        "The Advisor can see which scores have already reached their maximum.",
        "When revising a plan, the Advisor gets the same figures for both one-time and monthly benefits.",
      ],
    }],
  },
  {
    id: "2026-12-project-budget-check",
    kind: "minor",
    date: "2026-12-28",
    channel: "beta",
    banners: [{
      title: "Project budgets in Advisor drafts",
      items: [
        "The Advisor can see how much your country can spend on one project each month.",
        "If a draft exceeds its spending limit, the Advisor gets both amounts when revising the plan.",
        "Project estimates and budget checks now round the national limit down to the same cent.",
      ],
    }],
  },
  {
    id: "2026-12-memory-fix",
    kind: "minor",
    date: "2026-12-27",
    channel: "alpha",
    banners: [
      {
        title: "No more running out of memory",
        items: [
          "Fixed crashes in long sessions: every turn at war left some of its memory in use, and it added up until the game ran out.",
          "Every save the game made stayed in memory until you closed it. Now each one is let go once it is written.",
          "Rollback points are read only when you use them, instead of all being kept in memory.",
          "Several wars at once now take much less memory.",
          "The game gives more memory back between turns, and devices with little memory no longer work out the next turn ahead.",
          "A graphics hiccup during a war no longer stops the game with an error. The map comes back by itself.",
        ],
      },
    ],
  },
  {
    id: "2026-12-faster-wars-advisor-waits",
    kind: "minor",
    date: "2026-12-26",
    channel: "alpha",
    banners: [
      {
        title: "Faster wars, and an advisor that waits for you",
        items: [
          "Time skips fight long wars much faster. In a large war that has run for months, each day takes about half the time it did.",
          "Fleets, landings and troops crossing water now take the shortest way by sea.",
          "Without Autopilot, your advisor no longer sends anything by itself. Letters, terms of peace and deals wait under its reply until you press Send.",
          "With Autopilot on, it still sends what you handed over to it.",
          "Old saves whose fleets had to be moved to a harbour no longer lose the war's news for that turn.",
        ],
      },
    ],
  },
  {
    id: "2026-12-commander-runs-war",
    kind: "minor",
    date: "2026-12-23",
    channel: "alpha",
    banners: [
      {
        title: "Let your commander run the war",
        items: [
          "The War Room has a new switch, \"Commander runs my war\". The game's trained commander then leads your forces in every time skip.",
          "Hand over everything, or only your army, your fleets or your wings.",
          "Orders you give yourself still stand, and you can take command back at any time.",
          "It can ask you before it goes on the offensive or calls up more men than you keep in peace.",
          "It uses no AI requests, and the rest of your country stays in your hands.",
        ],
      },
    ],
  },
  {
    id: "2026-12-fixes-from-reports",
    kind: "minor",
    date: "2026-12-21",
    channel: "alpha",
    banners: [
      {
        title: "Fixes from your reports",
        items: [
          "A project that cannot be paid for or cannot hand over its land no longer stops a time skip.",
          "\"Play it out\" works as soon as an event is offered, even while the rest of the turn is still being shown.",
          "Scenarios can be archived, as games can. Archived ones wait under Archived in the Scenario Library.",
          "Going to war with an enemy your sworn allies are already fighting puts you in their war, instead of opening a second one.",
          "Settings suggests the models your own AI server offers, and lets you choose how many times a busy model is asked again.",
          "A renamed country keeps its new name everywhere, and advisors propose actions and projects more reliably.",
        ],
      },
    ],
  },
  {
    id: "2026-12-one-world-map",
    kind: "minor",
    date: "2026-12-20",
    channel: "alpha",
    banners: [
      {
        title: "One world map in the map editor",
        items: [
          "A new map in the map editor starts on Modern Day's own map, the real world's provinces. The older hand-drawn world map is no longer part of the game.",
          "Maps you saved in the map editor keep the regions you saved.",
          "On the website, a campaign begun on the hand-drawn map can no longer show that map.",
        ],
      },
    ],
  },
  {
    id: "2026-12-mods-countries-shared-flags",
    kind: "minor",
    date: "2026-12-19",
    channel: "alpha",
    banners: [
      {
        title: "Fixes for mods and shared flags",
        items: [
          "A mod that changes a country's figures, relations or wars now always reaches that country, even one the story has not touched yet.",
          "In a shared game, a flag that could not be sent once is tried again, instead of staying missing until you restart the game.",
        ],
      },
    ],
  },
  {
    // The owner, 2026-12-19: "you should also be able to one click remove scenarios youve uploaded"
    // (cloud/src/publish.js removeHubPost, communityHub.jsx RemoveFromHub).
    id: "2026-12-remove-from-hub",
    kind: "minor",
    date: "2026-12-19",
    channel: "alpha",
    banners: [
      {
        title: "Take your scenarios off the Hub",
        items: [
          "Open your scenario in the Community tab while signed in and press Remove from the Hub, then press it again to confirm.",
          "Publish to Hub also lists the posts linked to your account, each with its own Remove button.",
          "The scenario stays in your library, and you can publish it again whenever you like.",
        ],
      },
    ],
  },
  {
    // Propaganda lowers war weariness (runtime/warWeariness.js withPropaganda, peacePrompt.js PROPAGANDA_RULE). The
    // owner, 2026-12-15: "make sure propoganda can lower war wearyness, and let the ai know that".
    id: "2026-12-propaganda-weariness",
    kind: "minor",
    date: "2026-12-15",
    channel: "alpha",
    banners: [
      {
        title: "Propaganda eases war weariness",
        items: [
          "Order a propaganda campaign at home, such as newsreels, rallies or censored casualty lists, and your people grow less weary of the war.",
          "How much it helps depends on how big the campaign is, how long it runs and how your people take it.",
          "Other countries run their own campaigns too, so a weary enemy may hold out longer than you expect.",
        ],
      },
    ],
  },
  {
    // The owner, 2026-12-12: "can you use that so people can publish scenarios in one click by having cloudflare do
    // it for them?", "if someone published a scenario, thats linked to their account so they can see suggestions to
    // their scenario from any device on the account", "make specific perms be grantable to people"
    // (cloud/src/publish.js, cloud/src/permissions.js, account/hubPublish.js).
    id: "2026-12-one-click-publishing",
    kind: "minor",
    date: "2026-12-12",
    channel: "alpha",
    banners: [
      {
        title: "Publish to the Hub in one click",
        items: [
          "Signed in to your Open Historia account, Publish to Hub now posts your scenario for you: check its title and description, press Publish, and you are done. No GitHub account needed.",
          "It lists the scenarios you made or edited, so there is nothing else to look through.",
          "The post shows your Open Historia name, and pressing it opens your profile. Publishing the scenario again updates your post.",
          "Your posts are linked to your account, so suggested changes to them reach every device you sign in on.",
          "Moderation tools now go by permissions an administrator gives each moderator, one tool at a time.",
        ],
      },
    ],
  },
  {
    // The owner, 2026-12-12: "can you make it so cloudflare can add and remove tags like pinned and review from the gh
    // and manage scenarios?", and fuller account management for administrators (cloud/src/hub.js, HubPostTools.jsx).
    id: "2026-12-moderators-manage-community-posts",
    kind: "minor",
    date: "2026-12-12",
    channel: "alpha",
    banners: [
      {
        title: "Moderators can look after the Community tab",
        items: [
          "Moderators signed in to their account now see moderation controls on a Community post's page: they can put a post under review, which takes it out of the tab until it is checked, and take it off review again.",
          "Administrators can also pin a post to the top of the tab, take a post down and restore it.",
          "Every change asks for a reason and is recorded. Players see none of these controls.",
          "The moderation page has new Community and Accounts sections for the rest.",
        ],
      },
    ],
  },
  {
    // "people should be able to login with their google accounts" (the owner, 2026-12-12): the cloud's Google
    // client set (cloud/wrangler.toml OH_GOOGLE_CLIENT_ID, the secret OH_GOOGLE_CLIENT_SECRET), so the Account
    // screen's Google button shows (config.google).
    id: "2026-12-google-sign-in",
    kind: "minor",
    date: "2026-12-12",
    channel: "alpha",
    banners: [
      {
        title: "Sign in with Google",
        items: [
          "You can now make an Open Historia account, or sign in to one, with your Google account.",
          "Your synced games stay encrypted so that only you can read them: the first time, you choose a passphrase that unlocks them on your other devices.",
        ],
      },
    ],
  },
  {
    // "The engine could not read this map." (the owner's screenshot, 2026-12-12): the War workspace's worker never
    // loaded the forces engine's core (warPreviewWorker.js), so every overlay, Try it and Test fight failed.
    id: "2026-12-war-workspace-reads-maps",
    kind: "minor",
    date: "2026-12-12",
    channel: "alpha",
    banners: [
      {
        title: "The Workshop's war tools work again",
        items: [
          "The War workspace no longer says the engine could not read the map.",
          "Starting forces, fronts, ground, climate, sea and air, Try it and Test fight all show what the war engine makes of your map again.",
        ],
      },
    ],
  },
  {
    // The owner, 2026-12-12: "make it so the ai is able to change the flags for countries to other flags and is able to
    // make its own flags by making svgs and having it convert to the OH editable flag format" (runtime/aiFlags.js).
    id: "2026-12-ai-flags",
    kind: "minor",
    date: "2026-12-12",
    channel: "alpha",
    banners: [
      {
        title: "Countries can change their flags",
        items: [
          "When a revolution, a new regime or a union changes a country, the story can now change its flag too: to another country's flag, to one of your saved flags, or to a new flag it designs.",
          "The event that changes it says so, and the new flag shows on the map at once.",
          "A newly designed flag opens in the flag creator like any other, so you can edit it shape by shape.",
          "Before it changes a flag, the story can look through every flag there is (each country's, the built-in ones and your saved flags) by colour or name, to choose one that fits.",
          "It comes in the same answer as the rest of the time skip, so it costs no extra requests.",
        ],
      },
    ],
  },
  {
    // "startingForcesForWorkshop is not defined" (the owner's screenshot, 2026-12-12): MapEditor.jsx called it and
    // normalizeScenarioFronts without importing either, so opening a map in the Workshop stopped with an error.
    id: "2026-12-workshop-opens-again",
    kind: "minor",
    date: "2026-12-12",
    channel: "alpha",
    banners: [
      {
        title: "The Workshop opens again",
        items: [
          "Opening a map in the Workshop no longer stops with \"Something went wrong\".",
          "A scenario's starting forces and fronts open with it, ready to edit.",
          "Basing an air wing aboard a carrier in the war room no longer stops with an error.",
        ],
      },
    ],
  },
  {
    // Google Analytics and Umami removed from every build and every page (the owner, 2026-12-10: "remove umami and
    // google analytics from everything"): the consent gate, its setting, the server switch and the policy's section.
    id: "2026-12-no-visit-counters",
    kind: "minor",
    date: "2026-12-10",
    channel: "alpha",
    banners: [
      {
        title: "No more visit counters",
        items: [
          "Open Historia no longer counts visits. The game and the website load no analytics of any kind.",
          "You are no longer asked whether your visits may be counted, and the setting for it is gone from Privacy.",
          "The privacy policy says so.",
        ],
      },
    ],
  },
  {
    // The accounts the 2026-12-accounts notice announced, open at last: every build made from alpha now points at the
    // live cloud (api.openhistoria.com; .env.web, .env.android, .env.production). The owner, 2026-12-10: "On everywhere
    // on alpha". Google sign-in waits on its client, so only email and password for now.
    id: "2026-12-accounts-open",
    kind: "minor",
    date: "2026-12-10",
    channel: "alpha",
    banners: [
      {
        title: "Accounts are open",
        items: [
          "Make an Open Historia account from Account in the main menu, with an email and a password. Signing in is still optional.",
          "With an account, press Sync to carry your games, scenarios and settings to your other devices, encrypted so that only you can read them.",
          "The leaderboard is open: see who has played the most, and open a player's profile to see their achievements.",
          "Signing in with Google comes later.",
        ],
      },
    ],
  },
  {
    // The forces engine's core in Rust (docs/forces-rust-core.md), the joint plans and the supply mission, and the
    // commander retrained for the whole war on them (joint-1 generation 4; the owner, 2026-12-10: "ship it").
    id: "2026-12-joint-commander",
    kind: "minor",
    date: "2026-12-10",
    channel: "alpha",
    banners: [
      {
        title: "War on land, at sea and in the air together",
        items: [
          "Countries the computer leads now plan their war on land, at sea and in the air as one: landings from the sea, blockades of an enemy's coast, bombers and fighters over the head of an attack, bombers holding back an enemy's advance, and fleets sent to sink the enemy's.",
          "A new air mission cuts supply lines: from the war room's air wings, send bombers at the line an enemy feeds its troops along, and the troops it fed go short until it is laid again.",
          "The computer's commanders have been trained again for the whole war, and answer most ways of fighting better than before.",
          "Wars are worked out faster.",
        ],
      },
    ],
  },
  {
    // The rest of the designer's war tools (the owner, 2026-12-09): starting forces authored as the engine raises them,
    // fronts picked on the map, and "Try it" (Editor/rehearsal.js, Editor/testFight.js).
    id: "2026-12-designer-forces-try-it",
    kind: "minor",
    date: "2026-12-10",
    channel: "alpha",
    banners: [
      {
        title: "Starting forces and Try it",
        items: [
          "Place each country's starting armies, fleets and air wings on the map: what each formation is doing, how dug in it is, its army and general, fleets in port or on patrol, and aircraft aboard a named carrier.",
          "Pick a front's sides by clicking the map, give each member its own troops, and name its armies.",
          "Try it: rehearse your scenario's war with the real war engine for as many days as you like, stop it whenever you want, and watch it play back on the map with what each country gained and lost.",
          "Test fight: pit two kinds of troops against each other on the ground, in the weather and dug in as deep as you choose.",
        ],
      },
    ],
  },
  {
    // "the scenario designer and map editor stuff need to be edited and built with the new war engine in mind"
    // (the owner, 2026-12-09): the designer's military side and the Workshop's war tools, rebuilt around the forces
    // engine. docs/advanced-scenario-designer.md, docs/map-editor.md.
    id: "2026-12-designer-war-engine",
    kind: "minor",
    date: "2026-12-09",
    channel: "alpha",
    banners: [
      {
        title: "War tools for scenario makers",
        items: [
          "The Workshop has a War workspace: place forces, see your fronts on their real borders, and check what each country starts with, its harbours and airfields, how hard each region is to cross and the weather ahead, all as the game will read them.",
          "The designer's Military page offers only what the war really uses, says what each switch does, and lets you set land troop types' share and frontage and merchant shipping.",
          "Placed units are exactly what a country gets for that arm, and the designer now says so.",
          "A country with land at 0 has no army, the scenario's manpower share counts, and switching off mustering, fatigue, fortified lines, attrition or troops carried by air takes them out of the war.",
          "Front generals lead their own named armies, and aircraft placed on a carrier start aboard that ship.",
        ],
      },
    ],
  },
  {
    // "the whole [flag] editor needs a rework, make it so you can draw your own shapes and lines and things, and
    // so you can freeform, and so you dont just press a button to add a rectangle, but rather make the rectangle
    // with a rectangle creation tool like in actual vector art editors" (the owner, 2026-12-08); and the fix of
    // the handles that did not resize. docs/flag-creator.md.
    id: "2026-12-flag-drawing-tools",
    kind: "major",
    date: "2026-12-08",
    channel: "alpha",
    banners: [
      {
        theme: "flagCreator",
        scene: "tools",
        title: "Draw your flag",
        subtitle: "The flag creator is now a real drawing studio",
        lead: "Pick a tool and draw: drag out rectangles, ellipses, polygons and stars, draw lines, lay down curves with the pen or draw freely with the pencil, then shape any of it point by point.",
        sections: [
          {
            heading: "Tools to draw with",
            icon: "star",
            items: [
              "Rectangle, ellipse, polygon and star tools: drag to draw, Shift for even sides, Alt from the centre",
              "Lines, the pen for corners and curves, and the pencil for drawing freely, smoothed as you go",
              "Edit points: move them, pull out their curves, add or remove them, make them smooth or sharp",
              "An eyedropper, snapping to the flag, to other shapes and to a grid, and zoom with the wheel or two fingers",
            ],
          },
          {
            heading: "Shape and arrange",
            icon: "flag",
            items: [
              "Resize from any handle, turn in steps, flip, and type exact positions and sizes",
              "Select several with Shift or by dragging round them; group, align and space them evenly",
              "Unite, subtract, intersect and exclude shapes, turn anything into a path, or an outline into a shape",
              "Shapes with no fill, outlines with sharp, round or cut corners and flat, round or square ends",
            ],
          },
          {
            heading: "Fixed",
            icon: "book",
            items: [
              "Dragging a selected symbol's or shape's handles resizes it again",
              "Copy, cut and paste, keyboard shortcuts for every tool, and undo for every step",
            ],
          },
        ],
      },
    ],
  },
  {
    // Mods' strikes reach armies and fleets through the war engine's own rules, and mods press the game's buttons by
    // themselves again (2026-12-08).
    id: "2026-12-mod-strikes",
    kind: "minor",
    date: "2026-12-08",
    channel: "alpha",
    banners: [
      {
        title: "Mods can strike armies and fleets",
        items: [
          "A mod's strike now hits the armies and fleets where it lands, not only air wings, when time next passes.",
          "Mods can strike the armies, the fleets or both of a unit, a region or a country, now or some days later.",
          "Strikes follow the war's own rules: troops dug in lose less, worn-down troops fall back, and wrecked fleets sink.",
          "Mods can press the game's buttons by themselves again, such as the time skip, without waiting for your click.",
        ],
      },
    ],
  },
  {
    // The fixes from the review of the mods' sprites, editors and new reads (2026-12-08): what a player would notice of them.
    id: "2026-12-mod-fixes",
    kind: "minor",
    date: "2026-12-08",
    channel: "alpha",
    banners: [
      {
        title: "Mod fixes",
        items: [
          "A mod's sprite only takes the mouse where its picture is solid: through its see-through parts you drag, scroll and click the map and menus underneath.",
          "Exit Game and the game menu always take your click, whatever a mod puts over them.",
          "After you move the map, mods leave it alone for a few seconds, and never cut off the game's own moves such as a search's go to.",
          "A mod's question says which mod is asking and never takes your keyboard: click into it to answer.",
          "Text you have not finished in the mod editor is kept when you switch section, and renaming a sprite or a sound renames it in every script.",
          "Mods no longer read government finances in shared games, or before a time skip's events have been shown.",
        ],
      },
    ],
  },
  {
    // The fixes from the review of the whole war engine (2026-12-08): what a player would notice of them.
    id: "2026-12-war-engine-fixes",
    kind: "minor",
    date: "2026-12-08",
    channel: "alpha",
    banners: [
      {
        title: "War engine fixes",
        items: [
          "Ground taken in a war now shows on the map as the troops take it, without reloading the game.",
          "A region handed over whole stays its new holder's, small regions taken whole count as taken, and troops landed from the sea keep their supply after a game is loaded.",
          "Fleets pass between seas through the real straits and never sail over land, each fights from its own ports, and troops that cannot land are brought back ashore.",
          "Commanders weigh the odds by real fighting strength, and a call-up the country cannot fill is cut back.",
          "War news and the war room's reasons are in your language, with dates written out.",
          "With the army kept in your hands, Autopilot no longer moves your troops.",
        ],
      },
    ],
  },
  {
    id: "2026-12-sea-and-air",
    kind: "major",
    date: "2026-12-08",
    channel: "alpha",
    banners: [
      {
        theme: "seaAndAir",
        scene: "sea",
        title: "Navies That Fight Like Navies",
        subtitle: "THE WAR AT SEA, REBUILT",
        lead: "Fleets now sail from real harbours, find their enemy before they can fire on him, and shell the shore, with every shot drawn on the map.",
        sections: [
          {
            heading: "Harbours and fleets",
            icon: "ship",
            items: [
              "Fleets are based in harbours on real water, lakes and closed seas included, and never inland.",
              "Fleets in harbour lie stacked on its mark; a harbour the enemy takes sends them to your nearest.",
              "A fleet fires only on what your side has found; submarines are found only by ships and aircraft that hunt them.",
              "The side whose weapons reach farther fires first.",
            ],
          },
          {
            heading: "Ships against the shore",
            icon: "map",
            items: [
              "Order a fleet to bombard a place on the coast, and the coast's batteries fire back.",
              "Every bombardment, strike and battery shot is drawn as a line to its target on the day it happened.",
              "Land troops with bombardment and air cover in one order; troops ashore are supplied over the beach while you hold the water.",
            ],
          },
        ],
      },
      {
        theme: "seaAndAir",
        scene: "air",
        title: "An Air Force of Your Own",
        subtitle: "WINGS ON AIRFIELDS AND CARRIERS",
        lead: "Your aircraft are wings based at your airfields and on your carriers, flying the missions you give them.",
        sections: [
          {
            heading: "Wings",
            icon: "plane",
            items: [
              "The war room's Wings plate takes the place of Deploy Aircraft: hold the sky, support your army, strike, interdict, strike shipping, hunt submarines or scout, anywhere within reach.",
              "Enemy fighters and anti-aircraft fire meet your aircraft before their bombs fall.",
              "Drop troops from the air with a fighter escort, and build new aircraft in your factories.",
              "No circles are drawn: the line to the pointer shows whether a place is within reach.",
            ],
          },
          {
            heading: "Your scenario's own ships and aircraft",
            icon: "gear",
            items: [
              "Scenario makers choose what each ship and aircraft can do: its speed, range, weapons and what it can find.",
              "Start from a set, from galleys to stealth fighters, and mix them however you like.",
              "In the map editor, place harbours and airfields, mark water navigable or not, and put fleets in harbour and aircraft on a carrier's deck.",
              "Older saves keep fighting with exactly what they had.",
            ],
          },
        ],
      },
    ],
  },
  {
    // The forces engine, home on public alpha: every army on the world map as formations, the ground painted where
    // they march and kept after peace, the war room's tools and generals, the war at sea and in the air fought by
    // the same engine, countries that command their own wars, the advisor's Autopilot, and the report after a skip.
    // It replaces the battlefields (a game played on them is moved over by its player, in the war room, once). Its
    // own look: themes/CommandMap.jsx.
    id: "2026-12-war-engine",
    kind: "major",
    date: "2026-12-08",
    channel: "alpha",
    banners: [
      {
        theme: "commandMap",
        scene: "advance",
        title: "The New War Engine",
        subtitle: "Every army on the map itself",
        lead: "War is no longer fought on separate battlefields. Every country's army now stands on the world map as formations, and the border moves wherever they march.",
        sections: [
          {
            heading: "Formations",
            icon: "swords",
            items: [
              "An army is made of formations you can pick out, name and gather into armies, each marching at its own pace.",
              "Give a formation its mode: at ease, stationed, defending, attacking or conquering. Only conquering troops take ground.",
              "Order them to move, take, attack, hold, dig in or withdraw, and call up more when you need them.",
            ],
          },
          {
            heading: "Ground",
            icon: "map",
            items: [
              "Land is taken where troops actually walk, so a front can run through the middle of a region.",
              "Surround the enemy and the ring closes: the ground inside falls, and the troops in it are cut off.",
              "After a peace, each side keeps the ground the terms leave it, and a divided region shows what share each holds.",
            ],
          },
          {
            heading: "Conditions",
            icon: "rain",
            items: [
              "Weather, terrain and supply decide how fast troops move and how hard they fight.",
              "Supply follows the ground you hold. Troops that run short wait for it, and troops cut off from it are stuck.",
              "A war already being fought on the old battlefields goes on there until you move its armies over in the war room.",
            ],
          },
        ],
      },
      {
        theme: "commandMap",
        scene: "command",
        title: "The War Room",
        subtitle: "Draw the plan, then watch it march",
        lead: "The war room is where you command: draw on the map, speak to your generals, and send the fleet and the air force with the army.",
        sections: [
          {
            heading: "Tools",
            icon: "chess",
            items: [
              "Drag an arrow to send the formations you picked out advancing that way, or draw a line for them to form up along.",
              "Rehearse the days ahead before you commit, and see what you would take and what you would lose.",
              "Draw a diversion for an enemy spy to carry home in place of your real plan.",
            ],
          },
          {
            heading: "Generals",
            icon: "people",
            items: [
              "Form armies and give each a general. Speak to one general, or to all of them at once, in your own words.",
              "A general carries out what you ask and tells you when he objects.",
            ],
          },
          {
            heading: "Sea and air",
            icon: "ship",
            items: [
              "Fleets patrol, blockade, hunt convoys and escort your transports, and new ships are laid down in your shipyards.",
              "Land troops across the sea: your transports carry them, and your fleets see them over.",
              "Air wings fly over the fighting, and a storm, a blizzard or fog keeps them on the ground.",
            ],
          },
        ],
      },
      {
        theme: "commandMap",
        scene: "staff",
        title: "Judgement and Aftermath",
        subtitle: "A world that fights its own wars",
        lead: "Countries nobody plays now command their wars with judgement, your advisor can run yours for you, and every time skip ends with an account of what happened.",
        sections: [
          {
            heading: "Commanders",
            icon: "eye",
            items: [
              "Other countries plan their wars: they mass where the enemy is weak, defend what matters and deploy to suit the ground.",
              "Taking ground from a country at peace no longer starts a war by itself: that country decides how to answer.",
            ],
          },
          {
            heading: "Autopilot",
            icon: "gear",
            items: [
              "The advisor's Autopilot menu lets you choose what it handles for you, from the war on land, at sea and in the air to diplomacy and projects.",
              "Choose Full auto, or have your advisor ask you about big decisions with a question card you answer when you are ready.",
            ],
          },
          {
            heading: "Reports and saves",
            icon: "book",
            items: [
              "After a time skip, a report tells what each side took and lost, and the map plays back the troops' march.",
              "Wars take less time to work out, and saved games are smaller.",
              "When wars are fought in several places at once, each is worked out at the same time, so time skips finish sooner.",
            ],
          },
        ],
        button: "To the war room",
      },
    ],
  },
  {
    // Statistics V1.5, the national Treasury with borrowing and project financing, the Scenario Designer, and the
    // Political World and Advisor changes, as they reached alpha with the rest of its work. One short page in the
    // decorated default for now: its own theme, and a page for each headline, are still to be made (the words are
    // kept few until the language packs are regenerated: languagePacks.test.js holds them to nine tenths of the catalog).
    id: "2026-12-statistics-treasury-designer",
    kind: "major",
    date: "2026-12-07",
    channel: "alpha",
    banners: [
      {
        palette: { accent: "#d9b25f", ground: "#14120d" },
        title: "Statistics, the Treasury and the Scenario Designer",
        lead: "A country's figures now follow its land and its story, a government can keep real cash and borrow, and scenarios are built in one designer.",
        sections: [
          {
            heading: "Statistics",
            icon: "book",
            items: [
              "GDP and population grow through every time skip, and land that changes hands takes its people and economy with it.",
              "Scenario makers can lay out the Statistics screen themselves, and a figure nobody has assessed is never shown as zero.",
            ],
          },
          {
            heading: "The national Treasury",
            icon: "lock",
            items: [
              "Open a Treasury for your country to follow its revenue, spending and reserves, and to borrow at home or abroad.",
              "With a Treasury, projects are paid from the cash the government actually has. Without one, they run as before.",
            ],
          },
          {
            heading: "The Scenario Designer",
            icon: "map",
            items: [
              "The scenario editor is now one designer, with a workspace each for the world, politics, the military, statistics, simulation and rules.",
              "A scenario's Achievements and Mods are tabs of its Overview. The Map Editor is still its own tool.",
            ],
          },
          {
            heading: "Politics and advisors",
            icon: "people",
            items: [
              "Elections, successions, party mergers and splits now follow events, the economy and wars.",
              "Ask your advisor for an Action, a Project, a public statement or a diplomatic draft. Nothing takes effect until you approve it.",
            ],
          },
        ],
      },
    ],
  },
  {
    // Two rounds of review of the achievements, accounts, flag creator and modding work before it reached players
    // (2026-12-03 and 2026-12-07): what a player would notice of the fixes.
    id: "2026-12-review-fixes",
    kind: "minor",
    date: "2026-12-07",
    channel: "alpha",
    banners: [
      {
        title: "Fixes from two reviews",
        items: [
          "Undoing a turn can no longer unlock an achievement, count twice toward one, or make a mod or a scripted event react to the turn backwards.",
          "Renaming your country no longer counts as conquering it.",
          "A flag from another player in a shared game, a lobby or the Community tab is always a picture now, and a flag can no longer be a web address.",
          "On Android, Back works again on the main menu and closes the page the Open Historia mark opens.",
          "Cancelling a Google sign-in no longer leaves the sign-in form locked.",
          "A mod or a scenario's own achievements can no longer hold up a turn: each has a fixed share of time.",
          "The Community tab's switch between Scenarios, Flags and Mods is plainer, and each page slides in as you change it.",
        ],
      },
    ],
  },
  {
    // "add 'emergency updates' where it updates the instant it detects the update without being skipable, and there
    // is no option to 'open game anyway' when opening the game" (the owner, 2026-12-07): a release marked as one in
    // its feed (electron/emergencyUpdate.cjs), taken at launch and while the game is open (runtime/emergencyUpdate.js).
    id: "2026-12-emergency-updates",
    kind: "minor",
    date: "2026-12-07",
    channel: "alpha",
    banners: [
      {
        title: "Emergency updates",
        items: [
          "An update that fixes a serious problem, such as a security flaw or a bug that could damage saved games, now installs right away and cannot be skipped or put off.",
          "If one arrives while you are playing, the turn in progress finishes and your game is saved before the game updates and restarts.",
          "If it cannot be downloaded, the game says why and keeps trying. With no internet connection the game opens as it always did.",
          "Ordinary updates are unchanged: you can still open the game now and let them install later.",
        ],
      },
    ],
  },
  {
    // "make this a theme preset called darkborn" (the owner, 2026-12-01): black background, a deep brown surface and
    // a burnt orange accent, beside the other presets in Settings (runtime/uiTheme.js).
    id: "2026-12-darkborn-theme",
    kind: "minor",
    date: "2026-12-01",
    channel: "alpha",
    banners: [
      {
        title: "A new theme: Darkborn",
        items: [
          "Settings has a new interface theme, Darkborn: a black background, deep brown panels and a burnt orange accent.",
        ],
      },
    ],
  },
  {
    // One safe game language for achievements, scripted events and mods (runtime/language/): every program as blocks or as
    // text, switched at any time; scripted events that open as blocks with much more control; the main menu's Modding tab
    // (installed mods, the mod editor, files and the community hub, mods in shared games run on the host); and Describe
    // it, which writes a program from the player's words with one request to their own AI. Then (the owner, 2026-12-03)
    // scenario mods in the Workshop's Mods tab, and the Community tab's Scenarios / Flags / Mods switcher, flags shared
    // as their design and a PNG, never SVG; and mods' stages (sprites frame by frame, keys, collisions, clones) with their
    // own buttons and menus on the game's screen ("a lot of freedom", the owner). Its own look: themes/Modding.jsx.
    id: "2026-12-modding",
    kind: "major",
    date: "2026-12-03",
    channel: "alpha",
    banners: [
      {
        theme: "modding",
        scene: "events",
        title: "Scripted Events, Built Your Way",
        subtitle: "As blocks or as text, switched at any time",
        lead: "Any scripted event can now open as blocks in the Workshop. Decide exactly when it happens and what it does, then switch to text and back whenever you like: nothing is lost.",
        sections: [
          {
            heading: "Much more control",
            icon: "book",
            items: [
              "Start an event on any trigger the game knows, not only a date: a war, a treaty, a region changing hands, a figure moving.",
              "Waits, timers, chance, variables and branching outcomes, all decided by the game, never guessed.",
              "Ask the player a question with up to four answers, and carry on from the answer.",
              "Change the world directly: figures, regions, wars, treaties, relations and units. The AI is told what happened and writes what follows.",
            ],
          },
          {
            heading: "Two views, one program",
            icon: "note",
            items: [
              "The text view colours your program, offers the scenario's own names as you type, and marks mistakes where they are.",
              "Comments you write are kept, in text and in blocks.",
              "Your existing events open as blocks exactly as they were, and the simple form is still there for quick ones.",
              "Achievements can be written as text too.",
            ],
          },
        ],
      },
      {
        theme: "modding",
        scene: "mods",
        title: "The Modding Tab",
        subtitle: "Mods for every game you start",
        lead: "A new tab in the main menu. Make mods, install them from a file or the Community tab, turn them on and put them in order. Every new game you start takes the mods you turned on.",
        sections: [
          {
            heading: "What a mod can do",
            icon: "gear",
            items: [
              "Add figures of its own to every country, shown in the country panel.",
              "Add rules the AI follows in games using it, and events that change the world.",
              "Add simple panels with buttons that run it, and messages and questions for the player.",
              "Mods are written in blocks or text, never as code: a mod can never run code on your device.",
            ],
          },
          {
            heading: "Fair and shared",
            icon: "people",
            items: [
              "Each mod says whether it changes the world. A game using one that does earns only its scenario's achievements.",
              "Your saves remember their mods and tell you if one is missing or has changed.",
              "Share mods as files or publish them to the community.",
              "In a shared game the host's mods run for everyone, and players see them before they join.",
            ],
          },
          {
            heading: "Mods in scenarios",
            icon: "map",
            items: [
              "Scenario makers can give a scenario its own mods, in the Workshop's new Mods tab.",
              "They travel with the scenario and run in every game started from it, before your own mods.",
              "You see a scenario's mods before you start, and whether they change the world.",
            ],
          },
        ],
      },
      {
        theme: "modding",
        scene: "stage",
        title: "Make Anything",
        subtitle: "Sprites on the game's own screen",
        lead: "A mod can now put sprites on the game's screen: pictures with their own scripts, played frame by frame. A button is a sprite, a menu is a sprite a button shows, and a mini-game is sprites that move.",
        sections: [
          {
            heading: "Sprites",
            icon: "star",
            items: [
              "Costumes from your own pictures, sounds from your own files, and scripts for each sprite, in blocks or text.",
              "The editor has Code, Costumes and Sounds for the sprite you chose, the game's screen beside them, and every sprite as a tile under it. Drag a sprite into place and run it right there.",
              "Move, glide, turn, bounce, copy, show and hide; keys, clicks, the mouse, what touches what, and a timer.",
              "Make a block of your own from steps you use often, and keep it in My blocks for your other programs.",
              "Copy and paste blocks: a block with everything under it, into another script, sprite, program or mod, even after closing the game. Ctrl+C and Ctrl+V, the right-click menu, or the Copy and Paste buttons.",
            ],
          },
          {
            heading: "The game's own buttons",
            icon: "gear",
            items: [
              "Every button, window, list and text box of the game is a sprite in the same list as your own: the main screen, and everything inside Diplomacy, Actions, Projects, Government Finances, Rostra, the Advisor, the time skip, events, the country panel with its statistics and politics, Campaign Lore, Cheats and the game menu.",
              "In the editor each one looks exactly as it does in your game, once you have opened it in a game. Move, resize, turn or hide one, or give it a new look by adding a costume: its first costume is the look the game gave it. Each can be given scripts. Left alone, it does what it always has.",
              "The game menu and the Exit Game button are always yours: no mod can hide, cover or reprogram them, and a mod presses the game's buttons only right after you click or press a key.",
              "Sprites work with themes: a script can read your theme's colours, tint a sprite with one, and hear when you change theme.",
              "Attach a sprite to one of the game's menus and it moves, scrolls, opens and closes with it and stays inside its edges: a mod can add its own tab and page to the country panel.",
              "Scripts can run when a sprite or one of the game's menus appears or goes away.",
              "Sprites can read the game and tell the mod what happened, so the mod can change the world from them.",
              "Mods can send each other messages, so two mods can work together.",
              "Still the same safe blocks and text, never code: pictures are only ever pictures.",
            ],
          },
          {
            heading: "The map",
            icon: "map",
            items: [
              "A sprite can stand on the map: give it a latitude and a longitude and it moves with the map as you pan, zoom and turn it. Give it an altitude and, on the globe, it flies above the ground and passes behind the Earth: a mod can put satellites in orbit.",
              "Scripts can draw on the map: lines, circles, and regions or whole countries tinted in a colour. It is only a picture, and never changes who owns what.",
              "Scripts can run when you click the map, knowing the place, the country and the region, and can fly your view to a place.",
              "A mod can make its own strikes: one flies across the map and lands, and the mod decides what it does there, such as weakening the air wings nearby.",
            ],
          },
          {
            heading: "Your government",
            icon: "book",
            items: [
              "Mods can read your government's finances: the cash in the Treasury, revenue and spending, the lines of your budget, what you owe on loans and their interest, and what is left unpaid.",
              "Scripts can run when you take a loan or make a public statement, and can count the statements a country has made.",
              "A scenario's own statistics are in the blocks' menus by their names.",
            ],
          },
          {
            heading: "Achievements",
            icon: "note",
            items: [
              "Mods can react to achievements: when one is unlocked, or if you already have it.",
              "Scenario achievements can come in tiers: finish one and the next, harder one opens.",
            ],
          },
        ],
      },
      {
        theme: "modding",
        scene: "community",
        title: "The Community Tab",
        subtitle: "Scenarios, flags and mods, side by side",
        lead: "A switcher at the top of the Community tab lets you browse scenarios, flags and mods from the community hub.",
        sections: [
          {
            heading: "Flags",
            icon: "flag",
            items: [
              "Browse flags other players designed, and use one on your country in the game you have open.",
              "Edit a copy of a flag made in the flag creator, and make it your own.",
              "Design a flag and publish it for everyone. It is shared as its design and a picture, never as a file that could carry anything else.",
            ],
          },
          {
            heading: "Mods",
            icon: "gear",
            items: [
              "Find mods, install them, and update them when a new version is out.",
              "Each one says whether it changes the world before you install it.",
              "Turn them on and put them in order in the Modding tab.",
            ],
          },
        ],
      },
      {
        theme: "modding",
        scene: "describe",
        title: "Describe It",
        subtitle: "Say what you want, and look before you keep it",
        lead: "Write in your own words what an achievement, a scripted event or a mod should do. Your own AI writes it, and it opens as blocks for you to check, then save or discard.",
        sections: [
          {
            heading: "One request",
            icon: "note",
            items: [
              "It costs one request to your own AI connection, or two if the first answer needs fixing.",
              "You see which connection and model will answer before anything is sent.",
              "Nothing is kept until you choose Save.",
            ],
          },
          {
            heading: "Change it with words",
            icon: "palette",
            items: [
              "Ask for changes to a program you already have, and get the whole program back to look over.",
              "It uses your scenario's own countries, regions and events by name.",
            ],
          },
        ],
        button: "To the workbench",
      },
    ],
  },
  {
    // "in the flag menu, there should be a button that opens a full Vector art flag creator where you can easily make
    // your flag. base it on this, you can use as much code from this repo as you want, its perfect
    // https://github.com/storytold/vectorcraft" (the owner, 2026-12-01). The creator's core is crates/flagcraft, built
    // on VectorCraft's geometry and path operations; docs/flag-creator.md.
    id: "2026-12-flag-creator",
    kind: "major",
    date: "2026-12-02",
    channel: "alpha",
    banners: [
      {
        theme: "flagCreator",
        title: "Design your own flag",
        subtitle: "A vector flag creator in the flag menu and the Workshop",
        lead: "Open your country's flag menu and press Design a flag. Start from a template, add symbols and lettering, and save a sharp flag that shows everywhere your country does.",
        sections: [
          {
            heading: "Start fast",
            icon: "flag",
            items: [
              "Thirteen starting designs: stripes, crosses, cantons, saltires, borders and more",
              "Every common flag shape, from 2:3 and 1:2 to square",
              "A palette of flag colours, or any colour you like",
            ],
          },
          {
            heading: "Draw anything",
            icon: "star",
            items: [
              "Thirty symbols: stars, crescents, suns, crosses, crowns, an eagle, laurels and more",
              "Lettering in the game's own typefaces",
              "Layers, undo and redo, snapping, alignment and mirroring",
              "Combine shapes: unite, subtract, intersect and exclude",
            ],
          },
          {
            heading: "Bring your own",
            icon: "book",
            items: [
              "Open an SVG and edit its shapes",
              "Trace over your current flag",
              "Saved flags open again just as you left them, and work in shared games",
            ],
          },
        ],
        note: "Built on VectorCraft's geometry and path operations (MIT or Apache-2.0).",
      },
    ],
  },
  {
    // Optional accounts, as the owner asked: sign in with Google or an email and a password (account/session.js); every
    // one of a player's things synced across their devices when they press Sync (never by itself: the owner's decision,
    // 2026-12-07), end-to-end encrypted (account/sync/); a leaderboard of turns
    // played, output tokens and imports of the scenarios a player posted, whose players open into public profiles with all
    // their achievements; and public multiplayer lobbies, which need an account, with reports and moderators who can warn,
    // mute or ban. Without an account the game is exactly what it was. Its own look: themes/Accounts.jsx.
    id: "2026-12-accounts",
    kind: "major",
    date: "2026-12-02",
    channel: "alpha",
    banners: [
      {
        theme: "accounts",
        scene: "pass",
        title: "Accounts",
        subtitle: "Sign in with Google or an email, if you want to",
        lead: "You can now make an Open Historia account. Signing in is optional: everything works without one. With an account, you can sync your things between your devices, end-to-end encrypted so that only you can read them.",
        sections: [
          {
            heading: "Signing in",
            icon: "people",
            items: [
              "Sign in with Google, or with an email and a password, from Account in the main menu.",
              "Signing in is optional. Without an account the game works exactly as before, with everything kept on your device.",
              "Choose the name other players see. You can change it once a day.",
            ],
          },
          {
            heading: "Your account",
            icon: "gear",
            items: [
              "See every device signed in to your account, and sign out any of them.",
              "Change your password or make a new recovery code whenever you like.",
              "Signing out, or deleting your account, never touches the games on your device.",
            ],
          },
        ],
      },
      {
        theme: "accounts",
        scene: "sync",
        title: "Sync",
        subtitle: "Your things on every device, when you press Sync",
        lead: "Sign in on your computer and your phone, press Sync on each, and your games are on both. Everything is encrypted on your device before it leaves it: nobody else can read it, not even Open Historia.",
        sections: [
          {
            heading: "Sync is a button",
            icon: "gear",
            items: [
              "Sync runs when you press Sync: beside your name in the main menu once you are signed in, and on the Account page. Nothing is sent or received by itself.",
              "A dot on the button tells you this device has something that is not synced yet, and the button says what.",
              "Each sync says what it did: what was received, what was sent and what was kept as a copy, and when you last synced.",
              "If the game you have open was changed on another device, nothing is written over it: open another game, then press Sync again.",
            ],
          },
          {
            heading: "What syncs",
            icon: "phone",
            items: [
              "Your games, scenarios, Workshop maps, settings, AI connections and keys, and achievements.",
              "Restore points and downloaded maps stay on each device.",
              "A scenario you got from the Community tab and did not change is not uploaded: your other devices download it from the community again, and that never counts as an import.",
              "When a game, scenario or Workshop map was changed on two devices, both copies are kept.",
            ],
          },
          {
            heading: "End-to-end encrypted",
            icon: "lock",
            items: [
              "Everything you sync is encrypted on your device before it leaves it. Nobody else can read it, not even Open Historia.",
              "Keep the recovery code you are given when your account is made: if you forget your password, only it can open what you synced.",
              "With a Google account, a new device opens your synced things with your recovery code or a passphrase you set.",
              "Account shows when you last synced and how much of your space is used.",
            ],
          },
        ],
      },
      {
        theme: "accounts",
        scene: "board",
        title: "The Leaderboard",
        subtitle: "Who has played the most, and what they have achieved",
        lead: "Players with an account can appear on the new leaderboard. See who has played the most, open anyone on it, and see every achievement they have unlocked.",
        sections: [
          {
            heading: "The boards",
            icon: "star",
            items: [
              "Three boards: turns played, output tokens your AI has written, and imports of the scenarios you posted to the community.",
              "Your numbers are sent once a day at most, so a row can be up to a day behind. Each row says when it was last updated. Only what you play while signed in counts.",
              "You appear under your display name. To leave the board, turn off Show me on the leaderboard in Account.",
            ],
          },
          {
            heading: "Profiles",
            icon: "book",
            items: [
              "Open any player on the board to see when they joined and their three numbers.",
              "Their profile lists every achievement they have unlocked, with the date, and how far along they are toward the rest.",
            ],
          },
        ],
      },
      {
        theme: "accounts",
        scene: "lobbies",
        title: "Public Lobbies",
        subtitle: "Find a game, take a seat",
        lead: "Multiplayer games no longer need an invite code to be found. Browse the public games players are hosting and join one, or host your own for anyone signed in to find.",
        sections: [
          {
            heading: "Finding a game",
            icon: "map",
            items: [
              "Browse public games with their scenario, their host and the seats still open, and join one.",
              "Host a game as a public lobby, with a password if you only want friends to join.",
              "Public lobbies need an account. Games by invite code work as before, without one.",
            ],
          },
          {
            heading: "Playing fair",
            icon: "flag",
            items: [
              "In a public game, report a player from the lobby's seat list or the game's Players list: choose a reason and add a note.",
              "A moderator reads every report, and can warn a player, mute them, or ban them from public lobbies.",
            ],
          },
        ],
        button: "Take a seat",
      },
    ],
  },
  {
    // "make it so you can connect directly to a harness like codex, claude code, antigravity, opencode or others to
    // use as your provider. then get rid of the existing system that makes it so you have to manually send messages
    // and only works with timeskips" (the owner, 2026-12-01): coding agents answer as providers, and the Agent
    // Connection with its /answer is gone (docs/adr/0009-coding-agents-answer-as-providers.md).
    id: "2026-12-coding-agents",
    kind: "major",
    date: "2026-12-01",
    channel: "alpha",
    banners: [
      {
        theme: "codingAgents",
        title: "Coding Agents",
        subtitle: "Your own agent, answering every turn",
        lead: "On the desktop app, a coding agent you are already signed in to, such as Claude Code, Codex, OpenCode or Gemini CLI, can now answer for the game like any AI model, on your own plan.",
        sections: [
          {
            heading: "Plug in your agent",
            icon: "gear",
            items: [
              "Settings, AI, Coding agents lists every agent the game knows, with its version and whether it is signed in.",
              "Sign in from there, test it with one short question, and add it to your list of models.",
              "Choose its model and effort from the agent's own list, or keep its defaults.",
            ],
          },
          {
            heading: "Every call, by itself",
            icon: "star",
            items: [
              "Time skips, the Advisor, diplomacy, the Game Master and everything else are answered by the agent with no step from you.",
              "You no longer type /answer in a terminal: the old Agent entry becomes your installed agent, or goes if none is found.",
              "A time skip is still one request, and its events still appear as they are written.",
            ],
          },
          {
            heading: "Kept on a short leash",
            icon: "eye",
            items: [
              "The game runs the agent in an empty folder with its tools, files and web access turned off.",
              "Cancel stops it at once, and when it cannot answer, its own message shows and the next model in your list takes over.",
            ],
          },
          {
            heading: "Many agents",
            icon: "people",
            items: [
              "Antigravity, Cursor, GitHub Copilot, Qwen Code and other agents that speak the Agent Client Protocol work too, and so can one you name yourself.",
              "It needs the desktop app: the website and the Android app cannot run a program.",
            ],
          },
        ],
        button: "Plug it in",
      },
    ],
  },
  {
    // "lets build achievements. there should be 2 achievement types, global ones that are for the whole game, and ones
    // that can be made custom for scenarios ... using block code like scratch" (the owner). The game's own achievements
    // (runtime/achievements/globalAchievements.js) and a scenario's own, made with blocks in the Workshop's Achievements
    // tab, are one program format the engine runs as the world changes; no AI request. Not in shared games, and never in
    // a game the cheats changed (the owner's rulings, 2026-12-01).
    id: "2026-12-achievements",
    kind: "major",
    date: "2026-12-03",
    channel: "alpha",
    banners: [
      {
        theme: "achievements",
        scene: "cabinet",
        title: "Achievements",
        subtitle: "Over a hundred goals, in every scenario",
        lead: "Open Historia now keeps track of what you achieve. Win wars, sign treaties, outlast the impossible and hold the map: every achievement works in any scenario, and unlocks as you play.",
        sections: [
          {
            heading: "Earning them",
            icon: "star",
            items: [
              "Over a hundred achievements in war, diplomacy, projects, espionage, groups, survival, time and territory, some of them secret.",
              "They unlock as the world changes, whatever changed it, and a card tells you the moment one does.",
              "Progress bars count what takes longer, in one game or across all of your games.",
            ],
          },
          {
            heading: "Seeing them",
            icon: "book",
            items: [
              "Open Achievements from the Open Historia mark at the top left of the main menu, or from the game menu while you play.",
              "See what you have unlocked and when, how far along the rest are, and how much of the whole you have done. Hidden ones show as ??? until you find them.",
            ],
          },
          {
            heading: "Fair play",
            icon: "flag",
            items: [
              "A game changed with the cheats no longer earns achievements, and says so. What you unlocked before stays yours.",
              "Shared games do not earn achievements.",
            ],
          },
        ],
      },
      {
        theme: "achievements",
        scene: "blocks",
        title: "Make Your Own",
        subtitle: "Achievements for your scenarios, built from blocks",
        lead: "Scenario authors can give their scenarios achievements of their own, made by snapping blocks together, with no code to write.",
        sections: [
          {
            heading: "Building",
            icon: "gear",
            items: [
              "The Workshop has a new Achievements tab: name each achievement, say what it asks, pick its icon and choose whether it is hidden.",
              "Build its rule from blocks: when a war ends, wait for a treaty within 30 days, hold your regions for a year, count and compare, then unlock.",
              "Test a rule against your scenario before you share it.",
            ],
          },
          {
            heading: "Playing",
            icon: "people",
            items: [
              "A scenario's achievements travel with it, to the community too, and show under This scenario.",
              "The blocks work on phones and tablets as well as with a mouse.",
            ],
          },
        ],
        button: "Start earning",
      },
    ],
  },
  {
    // Five player reports (2026-11-26): a goal cut off at three lines; a played group's paid projects stalled for good
    // because its economy had never been read; a structure shown while a skip streamed, then gone from the turn it wrote;
    // a finished project's effects passed over in silence, on a narrow guess at the sheet's figures; a defeated group
    // still on the map.
    id: "2026-11-player-reports-fixed",
    kind: "minor",
    date: "2026-11-26",
    channel: "alpha",
    banners: [
      {
        title: "Fixes from your reports",
        items: [
          "A long standing goal and its progress reading now scroll in their card instead of being cut off.",
          "Projects of a country or group whose economy has not been assessed yet work at their planned pace instead of stalling for want of funds.",
          "Project effects can move any figure on the sheet, and a finished project lists what each effect did, or why it could not.",
          "Structures built in a time skip no longer vanish from the map when one detail of how they were written is off.",
          "A group that is defeated or dissolved is gone everywhere: its forces, its area, its wars and its talks.",
        ],
      },
    ],
  },
  {
    // Orbital beams: runtime/strikes.js "orbital beam" (BEAM_WEAPONS), drawn by Map/strikeScene.js planBeam/beamItemsAt; the story is
    // told it in Game/AI/gameplay.js, and writes it by its name like every other weapon.
    id: "2026-11-orbital-beams",
    kind: "minor",
    date: "2026-11-26",
    channel: "beta",
    banners: [
      {
        title: "Beams from orbit on the map",
        items: [
          "An ion cannon, an orbital laser or any other beam from the sky is now played on the map when an event tells of one.",
          "The beam gathers high above, comes down onto its target and burns there, leaving a scorch that glows on after it.",
          "A beam that is deflected stops on a shield above its target, which ripples where it meets it.",
        ],
      },
    ],
  },
  {
    "id": "2026-11-interactive-event-history",
    "kind": "major",
    "date": "2026-11-21",
    "channel": "beta",
    "banners": [
      {
        "theme": "campaignRecords",
        "scene": "history",
        "title": "Your decisions, remembered",
        "subtitle": "THE CAMPAIGN ARCHIVE",
        "lead": "The history you make is now easier to revisit, preserve and share.",
        "sections": [
          {
            "heading": "Interactive Events",
            "icon": "book",
            "items": [
              "Play interactive scenes in a roomier dedicated window.",
              "Reopen completed new scenes to read the original choices, your decisions and the responses.",
              "Same-day scenes are grouped with the preceding time skip in Events."
            ]
          },
          {
            "heading": "Campaign Lore",
            "icon": "note",
            "items": [
              "Open Campaign Lore in the Game menu to select world or player-focused history by date.",
              "Export or copy retained history as Markdown or JSON without an AI request.",
              "Choose whether to include private conversations, Actions, and interactive scene transcripts.",
              "Request an AI-written chronicle with references to actual recorded events."
            ]
          },
          {
            "heading": "Earlier events",
            "icon": "eye",
            "items": [
              "Browse earlier recorded events beyond the recent-turn picker, with search and category filters.",
              "Open older event records directly without rewinding your campaign."
            ]
          }
        ]
      },
      {
        "theme": "campaignRecords",
        "scene": "speech",
        "title": "Words that reach the world",
        "subtitle": "OFFICIAL PUBLIC COMMUNICATIONS",
        "lead": "Ask your advisors to help you address the public, then decide exactly what your government says.",
        "sections": [
          {
            "heading": "Draft and publish",
            "icon": "phone",
            "items": [
              "Ask your chief advisor or a domestic minister to draft an official statement in a single-player campaign.",
              "Review and edit the issuer, audience, title and wording before explicitly publishing.",
              "Address your own people, foreign populations, the international community or an institution."
            ]
          },
          {
            "heading": "A public record",
            "icon": "people",
            "items": [
              "Published statements enter campaign history and can shape the next time skip.",
              "Discuss or cancel drafts, and withdraw published statements before time advances.",
              "Advisors can discuss relevant public Rostra posts when social media is enabled."
            ]
          }
        ]
      },
      {
        "theme": "campaignRecords",
        "scene": "finance",
        "title": "Finance your projects",
        "subtitle": "FROM AGREEMENT TO INVESTMENT",
        "lead": "Turn recorded government loans into real project financing, with separate approval and disbursement.",
        "sections": [
          {
            "heading": "Review the terms",
            "icon": "book",
            "items": [
              "Review signed loan terms and actual disbursements from recorded campaign events.",
              "Use optional AI-assisted extraction, then confirm the amounts, accounting equivalent and existing debt treatment yourself.",
              "Available in single-player monetary campaigns; negotiated promises alone do not create funds."
            ]
          },
          {
            "heading": "Fund and repay",
            "icon": "gear",
            "items": [
              "Earmark finite cash or supplier payments for eligible projects, with interest, repayments and arrears tracked separately.",
              "Return unused funds and track outstanding loan principal in national debt.",
              "Project funding and completion estimates account for financing commitments."
            ]
          }
        ]
      },
      {
        "theme": "campaignRecords",
        "scene": "scenario",
        "title": "More control over history",
        "subtitle": "SCENARIO RULES AND EVERYDAY IMPROVEMENTS",
        "lead": "Give scenario authors more precise starting conditions and make the everyday campaign easier to use.",
        "sections": [
          {
            "heading": "Scripted events",
            "icon": "flag",
            "items": [
              "Require a country to be human-controlled or not human-controlled before an event fires.",
              "Author actual war declarations, subordinate-state arrangements and capital relocations, including in weighted outcomes.",
              "Native validation checks these outcomes before accepting a turn."
            ]
          },
          {
            "heading": "Scenario creation",
            "icon": "map",
            "items": [
              "Create up to 256 Day-one facts instead of 32.",
              "Manage starting diplomatic scores and descriptions from Scenario Politics, using search and country filters.",
              "Political World, Institutions and diplomatic relations managers now follow the selected interface theme.",
              "Opt eligible custom characters into reading authored simulation rules; access is off by default."
            ]
          },
          {
            "heading": "Map and presence",
            "icon": "gear",
            "items": [
              "Adjust when polity names disappear as you zoom in under Settings, Map, Labels.",
              "Select units, cities and appropriate structures even on non-interactable territory; water placement rules still apply.",
              "Discord Rich Presence follows the current campaign date and distinguishes saves with identical names."
            ]
          }
        ],
        "button": "Return to your world"
      }
    ]
  },
  {
    // Beta Map Editor V2 (N022): one player-facing major notice for the
    // verified P12-P19B creator workflow. Date is the preview's staging date,
    // to be rechecked against the actual distribution day before publication.
    id: "2026-11-map-editor-v2",
    kind: "major",
    date: "2026-11-21",
    channel: "beta",
    banners: [
      {
        theme: "mapEditorV2",
        scene: "draft",
        title: "A World of Your Making",
        subtitle: "THE MAP EDITOR, REIMAGINED",
        lead: "A new cartographer's workshop puts the shape of the world, its borders and its places at your fingertips.",
        sections: [
          {
            heading: "Shape the map",
            icon: "map",
            items: [
              "Draw, split and repaint regions with clearer tools and precise close-up controls.",
              "Find and select territory across large maps from a dedicated region workspace.",
              "Cut regions with Scissors and undo the split in one step.",
              "Zoom from Z1 to Z24 with finer close-up steps and compact mobile controls.",
            ],
          },
          {
            heading: "Find your tools",
            icon: "gear",
            items: [
              "Dedicated workspaces bring together polities, territory, places, groups and war geography.",
              "Search and edit from the map or the accompanying lists without hunting through scattered controls.",
              "View a temporary OpenStreetMap street reference when tracing modern geography.",
              "Use Hand to pan even while adjusting a reference image; switch to Select to move or resize it.",
            ],
          },
        ],
      },
      {
        theme: "mapEditorV2",
        scene: "polities",
        title: "Give Every Country a Name",
        subtitle: "IDENTITY IS MORE THAN A BORDER",
        lead: "Build countries that are more than coloured land: their identities, governments and place in the world matter.",
        sections: [
          {
            heading: "Polity identities",
            icon: "flag",
            items: [
              "Rename polities, manage their alternative names and keep their identities distinct.",
              "Create countries before giving them territory, or preserve a polity that has no land.",
              "Create a polity with selected regions and keep its country roster visible when opening detailed information.",
            ],
          },
          {
            heading: "Starting politics",
            icon: "people",
            items: [
              "Edit government details and starting relations for the scenario's Political World.",
              "Review the changes to your scenario separately from the map's working copy.",
            ],
          },
        ],
      },
      {
        theme: "mapEditorV2",
        scene: "publish",
        title: "Make History. Keep History.",
        subtitle: "YOUR OLD WORLD STAYS YOURS",
        lead: "Bring an entirely new world to life without sacrificing the scenario you were already building.",
        sections: [
          {
            heading: "Create another world",
            icon: "star",
            items: [
              "Generate a new world and publish it as its own scenario instead of replacing established historical politics.",
              "Regions, cities and polity colours are saved with the new scenario.",
              "Custom worlds retain only their own polity colours, while ordinary stock maps keep the colours they need.",
            ],
          },
          {
            heading: "Recover and play",
            icon: "book",
            items: [
              "Verified recovery maps give you a way back before major world replacements.",
              "Save the working map, apply changes to a scenario or start a game from the world you made.",
              "Paste regions and their newly imported records together, then undo or redo the whole paste in one step.",
            ],
          },
        ],
        button: "Enter the Workshop",
      },
    ],
  },
  {
    id: "2026-11-project-currency-clarity",
    kind: "minor",
    date: "2026-11-20",
    channel: "beta",
    banners: [
      {
        title: "Clearer Project finances",
        items: [
          "Project allowances, planned costs and recorded spending now display in your selected GDP currency.",
          "Project planners distinguish the game's accounting amounts from each country's domestic currency.",
          "Changing your display currency never changes existing Project costs or funding.",
        ],
      },
    ],
  },
  {
    // Four player reports (2026-11-19), each a whole Game Master request failed over one change inside one event: board ops the
    // projects rework had removed, still in its prompt; a building with no family, refused for the landmark the game itself
    // writes; a building half nested. One change that cannot be made is now left out and said (answerImpactOps.js).
    id: "2026-11-gm-one-change",
    kind: "minor",
    date: "2026-11-19",
    channel: "beta",
    banners: [
      {
        title: "Game Master requests that go through",
        items: [
          "When one change in a Game Master request is written wrong, only that change is left out, and the preview says so. The rest of the request still goes through.",
          "Game Master requests that put up a building on the map work again.",
          "The Game Master now opens, sets back, speeds up and ends projects the way the Projects board works today.",
          "A building a time skip puts up keeps the kind of icon it was given, and stays under construction when it is still being built.",
        ],
      },
    ],
  },
  {
    // "make it so you can have diplomacy with them like cartels and shit" (the owner, 2026-11-19): a group is a party
    // to relations and agreements like a country (runtime/groupParties.js), its leadership talks as the group it is,
    // and the diplomatic map draws it. Then "dont have the numbers be hardcoded ... add a button to diplomacy chat to
    // propose deal": every agreement's effects written by the AI (runtime/agreementEffects.js), and Propose deal.
    id: "2026-11-back-channels",
    kind: "major",
    date: "2026-11-19",
    channel: "beta",
    banners: [
      {
        theme: "backChannels",
        scene: "talk",
        title: "Back Channels",
        subtitle: "Talk to the cartels, the rebels and the militias",
        lead: "Groups are now parties to diplomacy as countries are. Open a conversation with any group on the map, and its leadership answers as what it is.",
        sections: [
          {
            heading: "Talking",
            icon: "people",
            items: [
              "Start a conversation with a group from the Diplomacy panel's list, from its area on the map (Talk to their leadership), or from a country's Groups on its territory.",
              "A cartel talks like a cartel and a rebel movement like rebels, from what the group is and wants.",
              "Groups can sit in group chats beside countries, and can write to you after a time skip.",
            ],
          },
        ],
      },
      {
        theme: "backChannels",
        scene: "deals",
        title: "Deals Written in Full",
        subtitle: "Propose any deal in your own words",
        sections: [
          {
            heading: "Proposing a deal",
            icon: "book",
            items: [
              "Every conversation with a country or a group has a parchment beside the message box: Propose deal. Write the deal out in your own words and send it.",
              "Their leadership answers in the same reply, accepting, refusing or countering, and writes the treaty as the game keeps it: its kind, its parties, its term, its terms and what it does.",
              "A counter-offer comes as a card you sign or decline. Every deal in force is listed in the conversation and in a country's dossier with what it does, and you can end it there, though breaking it costs what it says.",
            ],
          },
          {
            heading: "What deals do",
            icon: "swords",
            items: [
              "No deal runs on fixed numbers: what a treaty does when it is signed, every month, when it ends and if it is broken is written by the AI from both sides' economies, their relation, their wars and the terms, and the game carries out exactly that.",
              "That holds for every agreement, alliances and trade pacts as well as truces, protection money and crackdowns. The game only keeps a single deal from changing a country overnight.",
              "Countries the AI plays make deals with each other and with groups the same way, in conversations and in the time skip.",
            ],
          },
        ],
      },
      {
        theme: "backChannels",
        scene: "map",
        title: "Groups on the Diplomatic Map",
        subtitle: "Where every group stands with you",
        sections: [
          {
            heading: "Relations view",
            icon: "map",
            items: [
              "On the Diplomatic map's Relations view, each group's area is drawn in its standing with the focus country, a crackdown in a colour of its own.",
              "The legend lists the groups apart from the countries, and a group's card shows its relation and its deals with you.",
            ],
          },
        ],
      },
    ],
  },
  {
    // "add a button to edit your submitted actions instead of only being able to delete it" (the owner, 2026-11-19).
    id: "2026-11-edit-orders",
    kind: "minor",
    date: "2026-11-19",
    channel: "beta",
    banners: [
      {
        title: "Edit your orders",
        items: [
          "Every order waiting in Your Submitted Actions has an Edit button beside Delete: change its words in place, then Save (or press Enter), or Cancel (or press Esc).",
          "An edited order keeps its place in the queue and everything it carries, such as a troop move already on the map or whom a conversation invites.",
          "Orders a time skip has carried out, or is carrying out, cannot be edited. In a shared game, orders are edited while the round is open.",
        ],
      },
    ],
  },
  {
    // After beta 0.0.147 (2026-11-18): the owner's reports of that evening (Start that did nothing, Current that did
    // nothing, a guest left in a closed game) and his asks (a name to join with, a star on played countries, a
    // Players menu, the lobby's standing text gone); and the stat sheet refresh moved to Advanced statistics. The
    // shipped cards keep their words: what changed since is said here. Then the round bar made one slim line with the
    // host's controls in a dropdown ("make this whole overlay thing not always be on screen"), in the player's theme.
    id: "2026-11-shared-games-fixes",
    kind: "minor",
    date: "2026-11-19",
    channel: "beta",
    banners: [
      {
        title: "Shared games, smoother",
        items: [
          "Pick the name other players see you by when you join a shared game; a star marks every country a person plays (click it to see who), and the game menu has a Players list.",
          "In a shared game the round bar is one slim line at the top, in your interface theme: the round, its clock, I'm ready and Players. Everything the host can do is under Host, and nothing else stays open over the map.",
          "Start never waits for good: the lobby says what it waits for, a change the host's game takes more than two minutes over is stopped, and if the game cannot start the host is told why and can press Start again.",
          "When a shared game ends for you (the host stops it, can no longer be reached, or sends you away), you are taken straight back to the main menu, which tells you why.",
          "Current on your open shared game takes you back into it, and the lobby shows only what you can do in it.",
          "The stat sheet refresh is set in a country's Advanced statistics: every 6 months of game time by default, or Off.",
        ],
      },
    ],
  },
  {
    // "build C and D, and the host can choose, but no sending api keys" (the owner, 2026-11-15): who answers a player's message to a
    // country the AI plays is the host's choice (multiplayer/host/settings.js `replies`): the host's AI, or each player's own device.
    // "any issues should not be roughly patched or whackamoled, the core of the issue should be fixed archetecturally" (the owner,
    // 2026-11-15): the shared game's middle rebuilt: checked views, one order for every change, and the session saved with the game.
    // 2026-11-18, "is multiplayer ready now?": the rest of the redesign map (multiplayer-map/REMAINING.md) closed, which made this a
    // major update of its own look (themes/SharedWorlds.jsx).
    id: "2026-11-shared-game-replies",
    kind: "major",
    date: "2026-11-18",
    channel: "beta",
    banners: [
      {
        theme: "sharedWorlds",
        scene: "table",
        title: "Shared Worlds",
        subtitle: "One world, every player in it",
        lead: "Shared games are rebuilt so that everyone plays in the same world, each with their own country, their own secrets and their own say.",
        sections: [
          {
            heading: "Your seat",
            icon: "people",
            items: [
              "A shared game remembers who plays which country: share it again days later and every player gets their own country back.",
              "Your country stays yours while you are away: after the minutes the lobby states, the AI plays it until you return.",
              "Once the game has started, changing country needs the host's say. A player whose country is gone takes a free one or watches.",
              "A player the host releases cannot take that country back, and their queued orders, goal, advice, letters and open offers go with them.",
            ],
          },
          {
            heading: "Rounds",
            icon: "star",
            items: [
              "The round bar shows today's date and the day the round lands, and the Timeline panel shows the round.",
              "After a round the map shows its events one at a time as you read them, as a single-player skip does.",
              "Orders sent while a round is played count for the next one. An order left unanswered is marked overdue and no longer counts against the round.",
              "A round that fails waits for the host, who can try it again or cancel one that hangs. Nothing is ever made up.",
            ],
          },
          {
            heading: "One map on every screen",
            icon: "map",
            items: [
              "Every screen draws the host's map, its seas and projection included, and a copy of the scenario that differs is caught when you join.",
              "The host's settings, difficulty and the language the world is written in apply to every player, and the lobby says what decides each round.",
              "Joining no longer adds a copy of the game to your library, and your library stays as it was while the game is open.",
              "Players on the website and the Android app can join a game hosted on the desktop app again.",
            ],
          },
        ],
      },
      {
        theme: "sharedWorlds",
        scene: "ledger",
        title: "Who Pays",
        subtitle: "No key ever leaves your device",
        lead: "The host decides whose AI does what, and the lobby says plainly what each choice means for every player.",
        sections: [
          {
            heading: "Answers",
            icon: "book",
            items: [
              "The host chooses whose AI answers messages to countries the AI plays, the host's or each player's own, and how many a round the host's answers.",
              "With each player's own AI, the host sets how many messages a round its AI answers for governments that can act, such as one at war with you.",
              "A country's figures, parties and military ratings are written once for everyone, and cannot be rebuilt from scratch.",
              "No API key is ever sent to the host or to anyone else.",
            ],
          },
          {
            heading: "Taking turns",
            icon: "gear",
            items: [
              "The host can let players take turns to pay for each round's AI request, each on their own AI.",
              "The lobby warns that the paying player's device sees that round's whole request, every player's orders and secrets included, and could change what happens in it.",
              "If the paying player's AI fails or they leave, the round waits: the host can try again or pay for it.",
              "A player whose device has no AI that can pay is passed over, and each player's own AI settings decide what their turn spends.",
            ],
          },
          {
            heading: "Game Master",
            icon: "eye",
            items: [
              "The host can allow the Game Master in a shared game, and every player sees that it is on.",
              "Everyone is told of each change it makes, and can read the list of its changes.",
            ],
          },
        ],
      },
      {
        theme: "sharedWorlds",
        scene: "secrets",
        title: "Yours Alone",
        subtitle: "What you plan stays yours",
        lead: "What a player plans, writes and learns is their own until the world sees it happen.",
        sections: [
          {
            heading: "Orders",
            icon: "eye",
            items: [
              "What another player has only ordered stays theirs until the round is played: forces being raised, convoys, lines being fortified and a fleet's new orders.",
              "What already stands on the map is seen by everyone.",
              "Your Projects board changes only through your own panel and advisor, and your projects act on your own country, never on another player's.",
            ],
          },
          {
            heading: "Counsel",
            icon: "book",
            items: [
              "Your advisor remembers your talks, after a new invite code too.",
              "Your advisor's three suggested orders for each round are under Suggested Actions, and your standing goal guides your own government.",
              "Papers that reach your government arrive in your own correspondence, and your advisor flags each one.",
            ],
          },
          {
            heading: "Spies",
            icon: "eye",
            items: [
              "Every player's agents report, steal documents and run operations for their own service, and what they bring back is theirs alone.",
              "Each time skip knows every player's spies, and who spies on each player.",
              "Another player's spies never stall your projects, and nothing on your board gives their agents away.",
            ],
          },
        ],
      },
      {
        theme: "sharedWorlds",
        scene: "envoys",
        title: "Between Players",
        subtitle: "Peace, treaties and votes",
        lead: "Players make peace, sign treaties and vote together, and the world's governments write to every one of them.",
        sections: [
          {
            heading: "Peace and treaties",
            icon: "flag",
            items: [
              "Offer peace to another player in your chat with them: each country makes its own peace, and the war goes on for the rest.",
              "Two players can sign a treaty there, and it holds like any treaty in the world.",
              "Terms between two players are theirs alone until accepted, and a peace or treaty made between rounds is shown to everyone with the borders it moved.",
            ],
          },
          {
            heading: "Letters",
            icon: "book",
            items: [
              "Every player gets letters from other governments, and an ally's call for help reaches the player it calls on.",
              "Writing to a player who is away tells you so; once the AI plays their country, its government answers.",
              "Retry on an unanswered message asks for the answer again without sending your message twice.",
              "Renaming a conversation, adding a country to it or closing it applies for everyone in it.",
            ],
          },
          {
            heading: "Votes and institutions",
            icon: "people",
            items: [
              "Call a vote in a group conversation and its governments vote in it; each country votes once, for itself.",
              "In institutions every player casts their own vote, and the AI never votes for another player.",
              "An invitation to an institution reaches the player it is for, in a conversation of its own with an Accept button.",
            ],
          },
          {
            heading: "Rostra and demands",
            icon: "note",
            items: [
              "The host sets how many Rostra posts each player may make a round.",
              "Demands between an overlord and its puppet are made and answered from their cards.",
            ],
          },
        ],
      },
      {
        theme: "sharedWorlds",
        scene: "fronts",
        title: "Fair Fronts",
        subtitle: "One war, fought by the same rules",
        lead: "Wars between players are fought on the same map, by the same rules, with every refusal explained.",
        sections: [
          {
            heading: "Forces",
            icon: "swords",
            items: [
              "Two players fighting on one front can both order air strikes there without replacing each other's.",
              "You raise formations on your own land or the sea off it, and the limit of 15 counts only those you raised yourself.",
              "Releasing a colony or a puppet from your own land no longer moves you onto it: you keep your country and its army.",
              "When your people found a new country and the old one ends, your armies and air strikes go with you, and so do the structures on your new land.",
            ],
          },
          {
            heading: "Fair play",
            icon: "chess",
            items: [
              "Difficulty weighs each player against the countries the AI plays, and never favours one player over another.",
              "The host refuses an order for anything its game has switched off, and says why beside it. Its other words to you stay listed under Players.",
              "A structure can be moved only onto its own country's land or the sea off it.",
              "The military ranking and each country's Military card fill in during shared games.",
            ],
          },
        ],
        button: "Into the shared world",
      },
    ],
  },
  {
    // "readd the background ai for refreshing the stats where you could set how often it runs" and "there should be
    // an off choise in the thing where you pick how often it refreshes" (the owner, 2026-11-18): removed on
    // 2026-11-09 with the Background AI switch (bb37bd1e6); back with no setting of its own: "JUST IN THE ADVANCED
    // STATS MENU YOU CAN CHOOSE WHAT INTERVAL IT CHECKS AT AND YOU CAN SET THE INTERVAL TO OFF. BY DEFAULT ITS 6 MONTHS".
    // (Its card keeps the words it shipped with; the card above says how it is now.)
    id: "2026-11-stats-refresh",
    kind: "minor",
    date: "2026-11-18",
    channel: "beta",
    banners: [
      {
        title: "Stat sheets that keep up",
        items: [
          "Settings, AI requests, can keep countries' stat sheets up to date for you: pick Off, after every time skip, or every 2, 3, 5 or 10.",
          "After a time skip has finished, one background request brings up to date the sheets its news has changed, your own country's first, for up to 6 countries.",
          "It costs about one request every so many time skips, and stops at the day's cap of requests nobody pressed a button for. Off is the default.",
          "In a shared game it runs only on the host, while the host's AI answers for every player.",
        ],
      },
    ],
  },
  {
    // The review of everything (2026-11-18) found these in the game's own code while fixing shared games: planted
    // intelligence ran as another country's real work, a doubt stalled real work for good, an accepted invitation
    // never admitted the player, a structure moved across the date line went nowhere.
    id: "2026-11-intelligence-and-fixes",
    kind: "minor",
    date: "2026-11-18",
    channel: "beta",
    banners: [
      {
        title: "Intelligence you can trust",
        items: [
          "A programme you hear of through an agent who was turned against you is only what your service believes: it never becomes real.",
          "Doubtful intelligence now settles: once a new agent of yours reports from that country, the entry is marked Confirmed or Fabricated.",
          "Another country's real programme is no longer stopped because your service doubted the news, and an operation your agent reported shows on the battlefield.",
          "When you accept an invitation to join an institution, you become a member as soon as its members vote you in.",
          "Another country's project can no longer take your regions, and moving a building across the date line now works.",
        ],
      },
    ],
  },
  {
    // A Beta maintenance release for legacy Projects and their saved state.
    // A recovery operation always creates a separate game: old work is never
    // silently dropped just to fit the board, and in-play work can be shelved
    // only with the save owner's explicit choice.
    id: "2026-11-projects-recovery-safeguards",
    kind: "minor",
    date: "2026-11-17",
    channel: "beta",
    banners: [{
      title: "Projects, Safely Preserved",
      items: [
        "Recover older campaigns with oversized Projects boards from the Games library, without overwriting your original save.",
        "Choose which projects to shelve. Their complete records are kept, and you can restore or swap them later.",
        "Projects from older saves keep stable identities, and shared campaigns no longer mistake two projects with the same name.",
        "Project budgets now distinguish planned costs from payments, while historical scenarios can use time and effort instead of GDP.",
      ],
    }],
  },
  {
    // "the diplomatic map is shit, redesign it and make it have full integration with the political world", then "only on
    // alpha for now and ... be a major update" (the owner, 2026-11-15): four views (runtime/diplomaticViews.js), a legend
    // that counts what is shown (GameUI/DiplomaticLegend.jsx), lines from the focus country's capital, kept for each game.
    // On beta too since "commit to beta" (the owner, 2026-11-16).
    id: "2026-11-diplomatic-atlas",
    kind: "major",
    date: "2026-11-16",
    channel: "beta",
    banners: [
      {
        theme: "diplomaticAtlas",
        scene: "relations",
        title: "The Diplomatic Map, Redrawn",
        subtitle: "The whole political world on one map",
        lead: "The Diplomatic map now has four views: Relations, Wars, Blocs and Government. Each shows the whole world, with a legend that counts what is on the map.",
        sections: [
          {
            heading: "Relations",
            icon: "people",
            items: [
              "Every country is coloured by its standing with the focus country: war, ceasefire, alliance, guarantee, non-aggression, peace, military access, trade, or how warm relations are.",
              "Click any country to see the world from its side. Its card still opens as before, and Back to my country returns the focus to you.",
              "Countries with no relations on record look different from neutral ones, and puppets and overlords have colours of their own.",
            ],
          },
          {
            heading: "Lines and borders",
            icon: "map",
            items: [
              "Thin lines run from the focus country's capital to its allies, and dashed red ones to its enemies.",
              "Borders where enemies meet are lit, and hovering over a country tells you its tie to the focus in one short line.",
            ],
          },
        ],
      },
      {
        theme: "diplomaticAtlas",
        scene: "wars",
        title: "Every War, Every Bloc",
        subtitle: "Who fights whom, and who stands together",
        sections: [
          {
            heading: "Wars",
            icon: "swords",
            items: [
              "Every war in the world at once, each side in its own colour, with all the countries on a side shown together.",
              "Ceasefires are hatched, the borders where the sides meet are lit, and clicking a war in the legend picks it out.",
            ],
          },
          {
            heading: "Blocs and institutions",
            icon: "flag",
            items: [
              "Pick an institution, such as NATO, the EU or the UN, to see its members tinted and outlined as one area.",
              "Candidates, observers and suspended members each look different, and the view opens on the largest institution you belong to.",
            ],
          },
        ],
      },
      {
        theme: "diplomaticAtlas",
        scene: "government",
        title: "Governments and Spheres",
        subtitle: "How the world is ruled",
        sections: [
          {
            heading: "Government",
            icon: "book",
            items: [
              "Colour the world by regime, by how power is represented, by the ruling party's ideology, or by power tier.",
              "Puppets take a shade of their overlord's colour, hatched, and occupied land is hatched too.",
            ],
          },
          {
            heading: "A clearer legend",
            icon: "eye",
            items: [
              "The legend lists only what is on the map, with how many countries are in each entry. Click an entry to pick those countries out.",
              "The colours are stronger, easier to tell apart for colour-blind players, and no longer look like empty land. Each game remembers how you left the map.",
            ],
          },
        ],
        button: "To the map",
      },
    ],
  },
  {
    // "lets rework projects entirely… right now they dont actually effect the world actively and dont progress normally. it seems like
    // they just sit doing nothing" (the owner, 2026-11-15): the projects engine (runtime/projectEngine.js) runs every project's clock;
    // a project costs money a month, changes the world when done, can be started from the Projects tab, and other countries run their own.
    // Alpha first (the coordinator, 2026-11-15), then on beta since "commit to beta" (the owner, 2026-11-16).
    id: "2026-11-projects-that-build",
    kind: "major",
    date: "2026-11-16",
    channel: "beta",
    banners: [
      {
        theme: "projects",
        scene: "works",
        title: "Projects That Build",
        subtitle: "The work goes on while you play",
        lead: "Projects no longer wait for the story to remember them. Every day your budget pays for them, the work moves forward, and when one is finished it changes your country.",
        sections: [
          {
            heading: "Real progress",
            icon: "gear",
            items: [
              "Every project now advances day by day, at the pace its plan, its funding and your country's economy and stability allow.",
              "Checkpoints are reached on real dates, and the Projects tab shows when each project should be done.",
              "Each time skip is told what your projects will reach in it, so the story tells it as it happens.",
            ],
          },
          {
            heading: "Money matters",
            icon: "star",
            items: [
              "Each project costs a sum every month from your country's project budget, a share of its economy.",
              "Fund each one Off, Low, Normal or High: more money buys more speed. When the budget runs short, the best funded are paid first.",
              "A project left without money for a month stalls, and starts again by itself once there is money for it.",
            ],
          },
          {
            heading: "It changes the world",
            icon: "map",
            items: [
              "A finished project changes your country: its figures, its relations, new structures on the map, new unit types, even territory.",
              "Every effect has a limit, so no single project transforms a country overnight.",
              "Programmes that run on, like a standing patrol, give something back every month they are paid for.",
            ],
          },
        ],
      },
      {
        theme: "projects",
        scene: "plans",
        title: "Plan Your Own",
        subtitle: "Name it, plan it, start it",
        lead: "You can start projects yourself now, from the Projects tab in the Actions panel.",
        sections: [
          {
            heading: "New project",
            icon: "book",
            items: [
              "Write a name and what it is for, then press Plan it: one AI request drafts how long it takes, what it costs, its checkpoints and what it will do.",
              "Read the plan, then start it or discard it.",
              "Your advisor can still open projects for you once you decide on one.",
            ],
          },
          {
            heading: "Other countries",
            icon: "eye",
            items: [
              "Countries the AI plays now run projects of their own on the same rules, and the world's events tell how they go.",
              "Known projects abroad lists the ones your services know of; secret ones stay hidden until an agent finds them.",
            ],
          },
          {
            heading: "Setbacks and breakthroughs",
            icon: "swords",
            items: [
              "Strikes, sabotage, fires and windfalls can set a project back or bring it on, always for a reason an event tells.",
              "Projects from older saves carry on from where they stood, at no cost.",
            ],
          },
        ],
        button: "To the drafting table",
      },
    ],
  },
  {
    id: "2026-11-diplomatic-correspondence-refresh",
    kind: "minor",
    date: "2026-11-16",
    channel: "beta",
    banners: [
      {
        title: "A better diplomatic inbox",
        items: [
          "Recent diplomatic conversations now follow actual message activity, including new replies on the same game day, and retain their order after loading a save.",
          "Contacts can be searched by government or subject; on a wide screen the inbox stays alongside the open conversation.",
          "New letters do not move the list while you are reading older correspondence. Return to latest when you choose.",
          "Diplomatic messages and the composer now follow your interface theme instead of using a fixed bright-blue treatment.",
        ],
      },
    ],
  },
  {
    id: "2026-11-national-stats-improvements",
    kind: "minor",
    date: "2026-11-16",
    channel: "beta",
    banners: [
      {
        title: "More reliable national statistics",
        items: [
          "GDP per capita now consistently uses whole-polity GDP divided by the full population, with the core/integrated figure labeled separately.",
          "AI-generated events can no longer change GDP by supplying only a GDP-per-capita number; legacy sheets with both GDP and population also recalculate the ratio.",
          "GDP advances across time skips using each country's saved annual growth rate, without extra AI requests.",
          "Population advances only when an explicit demographic trend is recorded; legal territorial transfers pause stale national ledgers until reassessed.",
          "Refresh no longer calls AI solely because the date changed; Rebuild baseline remains available for a fresh assessment.",
        ],
      },
    ],
  },
  {
    // Issue #1000's save, again: in 1947 the German Reich, surrendered and dissolved in the story in 1945, was still a
    // great power on the map, and its weariness was told as if it still fought. A war's end now records who lost
    // (runtime/warEndings.js): occupations follow from it and a state dissolved in defeat leaves the map
    // (gameState.js dissolvePolity); weariness at peace is told as recovery (Game/AI/peacePrompt.js).
    id: "2026-11-wars-end-with-an-outcome",
    kind: "minor",
    date: "2026-11-15",
    channel: "beta",
    banners: [
      {
        title: "Wars end with an outcome",
        items: [
          "When a war has ended, the next time skip now says who lost it. Land a defeated occupier still holds goes back to its owner, and a state whose government was dissolved in defeat leaves the map: its land is divided among the powers that took it, and its armies go with it.",
          "A country still weary from a war that is over is now told as recovering, not as still fighting.",
        ],
      },
    ],
  },
  {
    // Advisor replies that promise a draft Action but omit the machine block
    // now receive a bounded semantic/format check, retaining native review.
    id: "2026-11-advisor-action-completeness",
    kind: "minor",
    date: "2026-11-15",
    channel: "beta",
    banners: [
      {
        title: "Clearer reviews for Advisors and Political World",
        items: [
          "Advisors now check for promised Action proposals accidentally missing from a reply and try to restore the review card.",
          "Actions still require Proceed. If recovery fails, the reply reports the problem rather than claiming the order is ready.",
          "Political World suggestions now summarize named changes rather than displaying internal paths and raw record JSON.",
          "Political World generation now asks for short, historically grounded ideology labels instead of long party biographies or manifestos.",
          "Advanced generation can target Standard, Rich or Full political detail for every active polity, including non-sovereign polities.",
        ],
      },
    ],
  },
  {
    // Individual Advisor group turns retain exclusive silent-pass validation;
    // a bounded format-only recovery prevents a stray memory suffix from
    // aborting an otherwise completed multi-minister conversation.
    id: "2026-11-advisor-group-silent-repair",
    kind: "minor",
    date: "2026-11-14",
    channel: "beta",
    banners: [
      {
        title: "Advisor group replies recover from invalid silence",
        items: [
          "Group chats can recover when a silent advisor adds private memory by mistake, without asking the other advisors to speak again.",
          "A silent advisor's private memory is never shown or saved; invalid replies still have to pass validation before joining the meeting.",
        ],
      },
    ],
  },
  {
    // Keep scenario-authored Day-One figures canonical. Harden native stats
    // decoding and require calibration only when an audit actually needs it.
    id: "2026-11-country-stats-reliability",
    kind: "minor",
    date: "2026-11-14",
    channel: "beta",
    banners: [
      {
        title: "More reliable country stats",
        items: [
          "Your scenario's starting country figures stay intact when you first open Stats.",
          "Stats generation handles regional figures from more AI models without losing valid rows.",
          "Rebuilding country stats still checks the country's territory and requires economic evidence.",
          "Game Master corrections no longer put standard economy values into custom stats, preventing a Stats refresh validation error.",
        ],
      },
    ],
  },
  {
    // "there should be absolutely no keywording done in this game anywhere its super unreliable ... and no whackamoleing issues. fix the core issue don't just patch it"
    // (the owner, 2026-11-13): every word list, English synonym table and a-z fold that judged meaning, replaced by the AI's structured answers, the game's own records and exact names.
    id: "2026-11-every-language-alike",
    kind: "minor",
    date: "2026-11-13",
    channel: "beta",
    banners: [
      {
        title: "Every language plays alike",
        items: [
          "The game no longer looks for English words to decide what happens. It reads what the AI records and the names on your map, so a game in any language plays like one in English.",
          "Land, armies and buildings move only by places written with their exact map names. A name the map doesn't have is left out and noted, never guessed, and never costs another AI request.",
          "Peace terms, treaties and puppet states use the game's own record form, so a peace made in French or Chinese changes the map just as one made in English.",
          "Countries, parties, leaders, wars and agents named in any alphabet are told apart, each country is drawn in a colour of its own, and renaming one written in Cyrillic or Chinese moves its regions with it.",
          "History, storylines, scripted events, Rostra posts and the Advisor's letters and searches written in Chinese, Japanese or Thai now work like any other.",
          "Scenario authors: a region type is water only when its Water switch is on, your own structure kinds and seasons are drawn as you pick them, and populations are typed in digits.",
        ],
      },
    ],
  },
  {
    // "add custom units types that have their own custom stats for scenarios so like a dragon troop that is an air troop and super strong and very tough"
    // (the owner, 2026-11-13): a scenario's own unit types (runtime/unitTypes.js), set in the scenario editor under Wars.
    id: "2026-11-custom-unit-types",
    kind: "minor",
    date: "2026-11-13",
    channel: "beta",
    banners: [
      {
        title: "Unit types of your own",
        items: [
          "Scenario authors can create their own unit types under Wars in the scenario editor's Features tab, each with a name, an icon and a kind.",
          "Set how hard each type hits, how much it can take and how fast it moves: a dragon can be an air unit five times as strong.",
          "Units of these types fight by their own figures in the air, on land and at sea, and only the countries you choose can raise them.",
        ],
      },
    ],
  },
  {
    // The owner's three follow-ups to the war foundations (2026-11-13): "Battlefields that seat a whole coalition", "Pin every ledger to its events before sorting",
    // "Remove the last word-list gates near the war system" (an annexation or capture told in words alone no longer moves the map).
    id: "2026-11-whole-coalitions",
    kind: "minor",
    date: "2026-11-13",
    channel: "beta",
    banners: [
      {
        title: "Whole coalitions, steadier records",
        items: [
          "Every member of a coalition now fights on its battlefields with troops of its own: a battlefield used to seat eight a side.",
          "Treaties, puppet changes, battlefield orders and storylines stay on the event the AI wrote them for, even when it lists a period's events out of date order.",
          "The map changes only by the region changes an event records, in every language: a capture or annexation told in words alone no longer moves it.",
          "War news such as rationing, patrols and artillery fire is no longer hidden or thrown out over its English wording, and a country can ration in the same turn its war begins.",
        ],
      },
    ],
  },
  {
    // "the entire war foundational archetecture is pretty weak ... we need to redesign the foundations and do a canonical war system rework" (the owner, 2026-11-13):
    // one war record for everything (runtime/warRecord.js), ids never reused, whole coalitions, nothing live cut, one settlement per skip and no retries.
    id: "2026-11-sturdier-wars",
    kind: "minor",
    date: "2026-11-13",
    channel: "beta",
    banners: [
      {
        title: "Sturdier wars",
        items: [
          "A war that ends and flares up again is now a new war, so the first keeps its history, treaty and reparations.",
          "Every member of a coalition counts, however large it is: a front opens wherever any of them borders the enemy.",
          "Ongoing wars, open peace offers, unanswered calls to arms and unpaid reparations are never dropped from the record.",
          "A time skip no longer asks the AI again over a war record that does not fit: it is fixed or left out, and the next turn is told.",
          "A pre-game history is no longer thrown away over one war, and a war already being fought is never set up twice.",
        ],
      },
    ],
  },
  {
    // Political World / Pre-history player-facing editor refresh. Keep the
    // delivery date aligned with the eventual Beta build before publishing.
    id: "2026-11-political-world-prehistory",
    kind: "minor",
    date: "2026-11-13",
    channel: "beta",
    banners: [
      {
        title: "Political World and starting history",
        items: [
          "Small parties now stay individually visible in the Political World party list, even when the chart groups them together.",
          "Parties now use freeform Ideology and Political position fields in the Scenario Editor and Country Editor.",
          "Generated political parties can use more flexible ideology and political-position descriptions.",
          "Create and edit starting relationships, agreements and ongoing storylines without generating pre-game history.",
          "Set relationship scores, treaty signatories, guarantees and access rights, and storyline participants, pressure and status.",
          "Existing treaties generated with Political World can now be edited or removed from your scenario's starting history.",
        ],
      },
    ],
  },
  {
    // "make it not play the war music whenever the war room is availible, because if you have deployed troops but no conflicts there should be no war music" (the owner, 2026-11-13):
    // the war room open on troops built up in peace played the battle music.
    id: "2026-11-war-music-only-in-war",
    kind: "minor",
    date: "2026-11-13",
    channel: "beta",
    banners: [
      {
        title: "War music only in war",
        items: [
          "Opening the War Room on troops gathered at a border in peacetime no longer plays the war music; it plays only while your country is in a conflict.",
        ],
      },
    ],
  },
  {
    // "make sure to follow all the signpath requirements for oss stuff" (the owner, 2026-11-12): SignPath Foundation requires the installer to show the privacy policy
    // and offer to switch off what the app sends on its own; the stable Windows app's files now carry its name and version for signing.
    id: "2026-11-installer-privacy-page",
    kind: "minor",
    date: "2026-11-12",
    channel: "beta",
    banners: [
      {
        title: "Privacy choices in the Windows installer",
        items: [
          "The Windows installer now has a privacy page: it says what the game contacts on its own, links the privacy policy, and lets you switch off update checks, the install count and Discord's link to the game.",
        ],
      },
    ],
  },
  {
    // Combined Beta release batch: PR #1016 (Advisor/Interactive Events/custom Stats/war integrity)
    // and the A4 Country Editor/GM capability + GDP display-currency changes.
    // Publish only in a Beta build containing both scopes. The date is the
    // player's release date; once shipped, never reuse or rename this id.
    id: "2026-11-advisor-country-tools",
    kind: "minor",
    date: "2026-11-12",
    channel: "beta",
    banners: [
      {
        title: "Steadier advisers and country tools",
        items: [
          "Advisers keep earlier conversations intact, and new Action proposals still need your review instead of changing orders already completed.",
          "Interactive Events now show the ending of the scene you played, even when other events occur during the same time skip.",
          "Scenario-defined national Stats can be edited without a territorial baseline, while unset values remain unset.",
          "Country Editor and Game Master can correct intelligence, military capability, war weariness and resources without overriding calculated Military Power.",
          "Choose GDP display currency in scenarios, new games or Settings: dollars, euros, pounds, rubles, rupees or yuan.",
          "Invalid battle records are rejected instead of being silently accepted as the result of a war.",
        ],
      },
    ],
  },
  {
    // "make the default currency in stats be dollars" (the owner, 2026-11-11): GDP was kept and shown in 2026 euros.
    id: "2026-11-stats-in-dollars",
    kind: "minor",
    date: "2026-11-11",
    channel: "beta",
    banners: [
      {
        title: "Stats in dollars",
        items: [
          "GDP and GDP per person are now counted and shown in 2026 US dollars instead of euros. Figures in games already under way keep their numbers.",
        ],
      },
    ],
  },
  {
    // "features disabled in scenarios and stuff should not have the stuff about them in the system prompts" (the owner, 2026-11-11):
    // espionage's fields and intelligence rating, and air or naval units, were still offered with those features off.
    id: "2026-11-features-off-left-out",
    kind: "minor",
    date: "2026-11-11",
    channel: "beta",
    banners: [
      {
        title: "Switched-off features left out",
        items: [
          "The AI is no longer told about what a scenario switched off: no spies or intelligence rating without espionage, and no aircraft or fleets without air units or navies.",
        ],
      },
    ],
  },
  {
    // "why doesnt it show the stuff anymore in cheats then" (the owner, 2026-11-10): a save's history from before the tiers was replaced whole by
    // a stub of eras the first tiered fold wrote unasked (runtime/historyTiers.js eraWordCount counted it as 0 words).
    id: "2026-11-older-history-kept",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Older history kept",
        items: [
          "A campaign's history written before it was kept year by year is no longer lost the first time a time skip folds it.",
          "Cheats → History Document shows the whole history again, with the standing facts the AI is always shown.",
        ],
      },
    ],
  },
  {
    // A scenario author, 2026-11-10 (a 1946 save, Chinese Civil War, 3-month skips): "a significant portion of the CCPs
    // army disappears and the land falls into Republic of China control". The front engine fed a body of ground only
    // through the one piece of home ground it held most of; the Communists' southern body held all of Jiangsu, their
    // own, and one cell more of Henan, which their northern body holds most of, so it was read as cut off and gave up
    // whole ten days later. runtime/fronts/supply.js suppliedBodies, constants.js SUPPLY_PIECE_SHARE.
    id: "2026-11-armies-on-their-own-land-stay-supplied",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Armies on their own land stay supplied",
        items: [
          "An army holding a province of its own country could be counted as encircled on a battlefield, and ten days later it vanished and all its ground went to the enemy. It is now supplied from that province, and only a truly encircled army surrenders.",
        ],
      },
    ],
  },
  {
    // "make it so the ai can very easily create a civil war and split a country in 2" (the owner, 2026-11-10):
    // AI/countrySplit.js; one regionControlOps entry with part, written out by splitCountryOps before the transfers are resolved.
    id: "2026-11-civil-wars-split-countries",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Civil wars split countries",
        items: [
          "A time skip can split a country in two in a civil war: the breakaway state takes one side of it and the war begins.",
          "The government keeps its capital and still claims the land the breakaway holds.",
        ],
      },
    ],
  },
  {
    // A player, 2026-11-10: "when a movement ousted the Lebanese government nothing actually changed on map despite the events and AI
    // recognizing the new Republic". AI/gameplay.js JUMP_LEVERS polityChanges line; polityTransitions.js landlessFoundings.
    id: "2026-11-overthrown-governments-rename",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Overthrown governments change the map",
        items: [
          "A government overthrown across a whole country now renames that country, instead of founding a new republic beside it with no land.",
          "A country founded with no land is pointed out to the next time skip, so it can give the country the land it rules.",
        ],
      },
    ],
  },
  {
    // Issue #1000 (a 1947 save): Germany had surrendered and its wars were ended, but 18 regions of Poland were still
    // under German control, so the map showed Poland German. Nothing ends an occupation when its war ends; the time skip
    // is now told which occupations outlive their war, and how that war ended, and its answer names who holds each
    // (Game/AI/standingContext.js occupationsAfterTheirWar, runtime/occupationSettlements.js).
    id: "2026-11-occupations-end-with-their-war",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Occupations end with their war",
        items: [
          "Land a country still occupied after its war ended, such as Poland held by Germany after its surrender, is now settled by the next time skip: handed back, or kept by treaty or annexation.",
        ],
      },
    ],
  },
  {
    // A player's log (Android stable #30, 2026-11-10): "Failed to save advisor conversation" 13 times in a row, each
    // "Action receipts cannot be created by an Advisor conversation save." The panel held a receipt the saved reply no
    // longer had (put back by an Undo after the approval), and the guard refused every save. It now keeps only the saved
    // receipts and saves the rest (runtime/advisorThreads.js replaceAdvisorThread), and the panel takes each reply's
    // receipts from the file whenever it changes (withSavedActionReceipts), so an Undo no longer leaves one behind.
    id: "2026-11-advisor-keeps-saving",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "The Advisor keeps saving",
        items: [
          "After an Advisor action you approved was undone, the Advisor could stop saving your conversation, and its replies were lost when the game closed. They are saved again.",
        ],
      },
    ],
  },
  {
    // "make them more detailed and look good" (the owner, 2026-11-10, of Rostra's newspaper, scroll and tablet looks):
    // GameUI/rostraDress.jsx; textures are SVG noise, never a gradient.
    id: "2026-11-rostra-looks-detailed",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Rostra's looks, in detail",
        items: [
          "The newspaper has a masthead and a lead story with a drop cap, printed on newsprint with a fold.",
          "The scroll is stained parchment, torn at the sides, between turned wooden rolls, with a wax seal.",
          "The stone tablet is chipped and cracked, with a laurel, names cut in capitals and grooved rules.",
        ],
      },
    ],
  },
  {
    // "make it so rostra can be themed as a phone, newspaper, scroll, and a stone tablet selected by the scenario designer in features"
    // (the owner, 2026-11-10): server/gameFeatures.js socialMedia setting "look"; GameUI/rostraLooks.js draws each.
    id: "2026-11-rostra-looks",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Rostra in four looks",
        items: [
          "A scenario's author can draw Rostra as a phone, a newspaper, a scroll or a stone tablet, in Features under Social media.",
        ],
      },
    ],
  },
  {
    // "remove the reccomended thing from command code on the popup when you start a game and dont have a configured key"
    // (the owner, 2026-11-10): GameUI/apiSetupPrompt.jsx ChoiceCard has no recommended badge or highlight.
    id: "2026-11-setup-choices-alike",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "The AI setup shows its three choices alike",
        items: [
          "Command Code is no longer marked as recommended in the AI setup that opens when you start a game without a key.",
        ],
      },
    ],
  },
  {
    // "make it be 7 days" (the owner, 2026-11-10): runtime/fronts/constants.js STAFF_STORY_ORDER_DAYS 45 -> 7; and the air line
    // says when the sky is held by fewer but stronger wings (fronts/brief.js skyStrongerNote, air.js skyHeld counts only wings with strength).
    id: "2026-11-commanders-change-course",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Commanders change course sooner",
        items: [
          "A country nobody plays keeps an order the story gave its front for a week, then its own commanders may change course.",
          "A side that holds the sky with fewer wings than the other is told as holding it with fewer but stronger ones, and worn-out wings are no longer counted.",
        ],
      },
    ],
  },
  {
    // "why does fighting the war take 60 seconds ... the whole thing about fighting in brest never happened"; "now ive
    // captured berlin and the game is still talking about things that happened historically"; "make it so the war
    // engine makes other countries reinforce more" (a player, 2026-11-10). runtime/fronts/brief.js lineGeography,
    // AI/frontTurn.js frontPlaceTold, frontReportEvents and checkContests, runtime/fronts/engine.js staffCallUp,
    // runtime/fronts/climate.js yearOf, AI/frontPrethink.js prethinkLengths.
    id: "2026-11-fronts-and-story-agree",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "The war and its story agree",
        items: [
          "The story is told where each front runs and who holds whose land, so a war that has turned against history is told where it is really fought.",
          "A captured city appears on the map with the event that reports it. Where no event names it, the war reports it itself.",
          "A region far behind the front line is no longer left contested, and a side can only contest ground it can reach.",
          "Countries nobody plays call up fresh troops when their line is thin or they lose ground, and most of all when their capital is at stake. A country that has lost its capital fights to take it back.",
          "Long skips fight their war faster, and while you read, the next period is worked out for the longer skips too.",
        ],
      },
    ],
  },
  {
    // "readd the idle diplomacy setting so you can disable it (no more limiting it tho, it should be unlimited if its
    // enabled)" (the owner, 2026-11-09): MAP_SETTING_KEYS.idleDiplomacy in Settings → AI → AI requests, and
    // requestBudget.js UNCAPPED_BACKGROUND_TASKS keeps idle diplomacy out of the background daily cap.
    id: "2026-11-idle-diplomacy-switch",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Turn off countries writing to you",
        items: [
          "Settings → AI → AI requests has a new switch, Countries write to me between time skips. Turn it off and no country writes to you between time skips unless you write first.",
          "While it is on, countries writing to you no longer count toward the 30 background requests a day, and are no longer stopped by them.",
        ],
      },
    ],
  },
  {
    // A world event filed "Not recorded: the game could not tell it was your government's order" (a player, 2026-11):
    // nativeWorldIntegrity.js reads whose choice an event is from its actors, records and operations, never its words.
    // Scripted events: worldDirection.js applyTerritoryTempo, AI/scriptedEventImpacts.js (the fallback's impacts), and
    // a refused dissolution in the receipt (receiptPlayerNotes.js dissolutionRefusedNote).
    id: "2026-11-world-events-and-scripted-beats",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "World events stay, scripted events take effect",
        items: [
          "A world event that mentions your country is no longer thrown out as a decision of your government's. Only an event that has your country act is checked against your orders.",
          "A scripted event's map changes happen in full, even in a scenario that limits how fast the map may change.",
          "When a time skip falls back to stand-in events, a scripted event still makes the changes its author attached.",
          "When a country cannot be dissolved because its land was given to no one, the time skip's notes say so.",
        ],
      },
    ],
  },
  {
    // "why does it write all the events now before giving them to you instead of each event appearing as its written" (the owner,
    // 2026-11-10): AI/geminiAnswer.js asks a Gemini skip's lookups first and its answer as streamed text.
    id: "2026-11-gemini-live-events",
    kind: "minor",
    date: "2026-11-10",
    channel: "beta",
    banners: [
      {
        title: "Events appear as they are written again",
        items: [
          "On Gemini with lookup functions on, a time skip's events appear one by one as the AI writes them again, instead of all at once at the end.",
          "Those skips no longer waste a request on a first attempt Gemini refused.",
        ],
      },
    ],
  },
  {
    // "make it so in the scripted events there is a mini map thing so you can easily select regions for things instead
    // of needing to manually type out each one"; "upgrade the scripted events editor so there is an easy thing to add
    // Impacts yourself"; "make it so events can remove all claims on territory on a country" (the owner, 2026-11-09):
    // ScriptedRegionPicker.jsx, ScriptedImpactsEditor.jsx, server/scriptedImpacts.js, AI/scriptedEventImpacts.js.
    id: "2026-11-scripted-event-impacts",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Scripted events: pick regions and impacts on a map",
        items: [
          "Pick regions on a map of the scenario and their names go into a scripted event's text, spelled exactly as the map spells them.",
          "Add impacts to a scripted event or an outcome: regions changing hands, new countries, annexations, claims, occupations and new leaders. They happen on the map exactly as set when the event fires.",
          "An impact can remove every claim on a country's territory, or only one claimant's.",
        ],
      },
    ],
  },
  {
    // "it seems sometimes events to do with war aren't being represented on the map"; "Script Events ... seem to fail
    // transfer specifically named regions ... a polity isn't annexed or dismantled completely ... claims staying from
    // the dismantled polity" (players, 2026-11); "make it so events can remove all claims on territory on a country"
    // (the owner, 2026-11-09). regionMatch.js foldedRegionIndex, storyMarch.js, gameState.js dissolvedPolityLand,
    // claimsByCountry.js.
    id: "2026-11-map-changes-land",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "The map keeps up with the story",
        items: [
          "Regions named without their accents, like Chisinau for Chişinău, now change hands on the map.",
          "An army that takes one city can march on and take the next in the same turn.",
          "A country that is annexed and dismantled leaves nothing behind: its land, its troops and every claim it made.",
          "Events can clear every claim on a country's land at once, or one country's claims on it.",
        ],
      },
    ],
  },
  {
    // Francesco Inzerillo, PR #988 (ported to beta at the owner's word, 2026-11-09): a scenario's own statistics keep a
    // missing value missing (runtime/statIndexDefinitions.js readCustomStatNumber), never a zero.
    id: "2026-11-stats-missing-values",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [{
      title: "Missing statistics stay unknown",
      items: [
        "Unavailable values on a scenario's national sheet appear as a dash; recorded zeros remain visible.",
        "Historical charts leave gaps where observations are missing, and rankings include only recorded figures.",
        "Blank or invalid custom values no longer replace recorded figures with zero.",
      ],
    }],
  },
  {
    // "right now in modern day countries go by the kingdom of spain or the french republic, rename all these
    // countries by their more common names ... leave the us's name as it is tho"; "many countries are just gray for no
    // reason sometimes" (the owner, 2026-11-09): server/commonNames.js brings an older Modern Day world across once,
    // in both stores; ownerColors.js finds a country's colour under its other names.
    id: "2026-11-common-country-names",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Common country names in older Modern Day games",
        items: [
          "Older copies of Modern Day and the games started on them now call countries by their common names, like Spain and France.",
          "Countries no longer turn grey when the scenario's colour list does not name them.",
        ],
      },
    ],
  },
  {
    // "for themes, it themes the buttons themselfs but not the button tray. or the search button"; "it also doesnt
    // theme this" (the date bar) (the owner, 2026-11-09). The dock's tray, search, the date bar and the map-mode switch
    // read --oh-ui-glass-pill (chat.jsx Toolbar, search.jsx, time.jsx widgetSurface, MapModeSelector.jsx); the
    // Advisor's lines and highlights read --oh-ui-line/-hover/-active (advisorDossier.css).
    id: "2026-11-themes-reach-the-tray",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Themes reach the dock and the date",
        items: [
          "Your theme now colours the tray round the Chat, Actions and Rostra buttons, the search button, the date bar and the map-mode switch, not only the buttons on them.",
          "The Advisor's borders and highlighted rows follow your theme too.",
        ],
      },
    ],
  },
  {
    // "make it so you can minimize the standing goal and it is auto minimized when suggested actions are opened or
    // submitted actions are opened ... also make the actions tab resizable vertically" (the owner, 2026-11-09):
    // actions.jsx StandingGoal and PanelResizeHandle, actionsPanelLayout.js.
    id: "2026-11-actions-panel-room",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "More room in the Actions panel",
        items: [
          "The standing goal folds down to one line, and folds itself away when you open your suggested or submitted actions.",
          "Drag the top edge of the Actions panel to make it taller or shorter; double-click the edge for the usual height.",
          "The panel remembers both the next time you open it.",
        ],
      },
    ],
  },
  {
    // "make it so air transports work like train and boat except they can go over anywhere, but they can carry less
    // troops and there is a chance they can be intercepted (when over enemy territory but they can be deployed into
    // enemy territory) also make different transport types disableable in features and if a country has their
    // airforce or navy disabled by being set to zero they cant use those transports" (the owner, 2026-11-09).
    id: "2026-11-air-transport",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Troops by air",
        items: [
          "The War Room's Transport flies troops straight over land and sea to any place, into enemy land too, where they land and fight.",
          "An airlift carries fewer troops than rail or sea: 3 formations from 1936 and 6 from 1960, up to twice that with a strong air force.",
          "Over enemy ground the enemy's aircraft can intercept it, and part or all of the troops aboard are lost.",
          "Rail, sea and air transport each have their own switch under Wars in Features.",
          "A country whose navy is set to 0 cannot send troops by sea, and one whose air force is 0 cannot fly them.",
        ],
      },
    ],
  },
  {
    // "make the ai on medium mode be realistic about technological developments because a user was able to make mind
    // control nanobots in 2 months which makes no sense" (the owner, 2026-11-09): runtime/difficulty.js
    // DIFFICULTY_PRIORITY_COMMON, at every level.
    id: "2026-11-technology-at-its-real-pace",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Technology at its real pace",
        items: [
          "Inventions now take the science, industry, money and years of research they really would.",
          "An order to build something beyond your era's science gets early research, a long programme or a failure, not a working device within months.",
          "This holds at every difficulty: the level still decides how well a sound programme goes.",
        ],
      },
    ],
  },
  {
    // "only if the war is against the group. otherwise the group keeps its occupation", and "if someone is at war with
    // a group on territory they do not own, it should create another group there that takes the area from the group
    // without actually annexing the territory" (the owner, 2026-11-09): runtime/fronts/day.js settleRegions forceFor,
    // battle.js groupSideOf, runtime/groups.js `owner`. And a stray groupOps take naming a country no longer makes it a
    // group to the engine (AI/frontTurn.js runTurnFronts foundedGroups).
    id: "2026-11-group-occupation",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Wars across a group's ground",
        items: [
          "Ground inside a group's area is taken from the group only by a side at war with it: in any other war the group keeps its area there.",
          "A country at war with a group on another country's land takes that ground as a force of its own, a new group, and annexes nothing: the land stays that country's.",
          "That force's ground counts for its country in every war the country fights, so the battlefield against the group goes on across it.",
          "A time skip that named a country as if it were a group no longer turns that country's conquests into a group's area.",
        ],
      },
    ],
  },
  {
    // "make it so if there are multiple minor update annoucements, it merges them all into one changelog" (the owner,
    // 2026-11-09): several minor updates owed at one opening are one card (updateNotices.js noticePages).
    id: "2026-11-minor-changelog",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "One changelog for small updates",
        items: [
          "When you missed several small updates, they are now listed together on one card, newest first, instead of one card each.",
          "Major updates still open on their own pages first.",
        ],
      },
    ],
  },
  {
    // "why are all the agents that run after a time skip running now ... remove the stuff relating to those things
    // entirely" and "get rid of the background agent" (the owner, 2026-11-07). The Background AI switch went, with the
    // three requests after a skip: the Stats refresh of tracked countries, the event consolidator and the turn review.
    // What ran in the background stays, under a fixed cap ("dont remove idle diplomacy", "same with background spy
    // stuff", "also do the intelligence ratings, and stats and military figures written ahead of time").
    id: "2026-11-no-background-ai",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Nothing asked after a time skip",
        items: [
          "A time skip no longer makes requests after it: the automatic Stats refresh, the separate history summary and the after-skip checks are gone.",
          "Your campaign's history is still folded into its history document, inside the time skip itself.",
          "The Background AI switch is gone. What the game does while you are not pressing anything (countries writing to you, your agents' reports, first readings of a country) always runs, and stops at 30 requests a day, or sooner when less than a tenth of your day's requests is left.",
          "Historical tracking is gone from Stats: refresh a country's sheet from its own ↻ menu.",
        ],
      },
    ],
  },
  {
    // "in multiplayer you cant do diplomacy if you arent the host": a thread a player began from a country's panel,
    // the map, the advisor or the War Room was made up and saved on the player's own screen, where a shared game
    // saves nothing, and the host refused its first line ("You are not in that conversation"). The host had threads
    // of its own to fall back on; a guest had none. Such a thread now waits on the screen until its first line opens
    // it on the host (multiplayer/client/sharedThreads.js), and opens there once the host's view brings it back.
    id: "2026-11-shared-game-diplomacy",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Diplomacy for every player in shared games",
        items: [
          "In a shared game, a conversation you start from a country’s panel, the map, your advisor or the War Room now reaches the host, and the AI’s governments answer you in it. Players who were not hosting were told they were not in that conversation.",
          "Your first message opens the conversation, and it stays open on your screen for the answer.",
        ],
      },
    ],
  },
  {
    // The owner, 2026-11-09: "3d terrain and warfronts do not seem to work together, the war terrain is not 3d". A
    // battlefield's ground and the bare map put back under it are layers that draw themselves, which MapLibre does not
    // lay on the terrain as it does its fills: they were drawn at the sea's level, apart from the country round them.
    // The ground now draws into the terrain's own tiles (renderToTerrainTile, Map/frontGroundLayer.js); the bare map,
    // drawn where the ground cannot be, is lifted by the terrain's heights (Map/terrainDrape.js).
    id: "2026-11-battlefields-on-3d-terrain",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Battlefields on the 3D terrain",
        items: [
          "With 3D terrain on, a battlefield’s ground and its moving front now lie on the hills like the rest of the map, instead of sitting flat apart from it when you tilt the map.",
        ],
      },
    ],
  },
  {
    // "it looks like there are alot of issues involving wars with groups including issues with the dynamic borders and
    // duel occupied territory" (the owner), and a player at war with Türkiye who could deploy only in the west while
    // holding Syria (runtime/fronts/engine.js examineWar, landChanged, pairSideOf; runtime/fronts/warRoomOps.js
    // deployBattlefieldOf; AI/frontTurn.js planFrontMoments).
    id: "2026-11-fronts-on-every-border",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "A front on every border",
        items: [
          "A war fought along two borders far apart has a battlefield on each, including one the world had no room for until another war ended.",
          "Land handed over during a time skip opens its front in that same skip.",
          "A deployment line drawn over your war's other battlefield goes to that battlefield, and the War Room turns to it.",
          "A group's gains and losses move its front the day they happen, and a group that rises in a time skip takes ground as a group, never as a new country.",
          "A group in nobody's war no longer stops a war across the border it holds.",
        ],
      },
    ],
  },
  {
    // A player's report (2026-11-09): a war with the Netherlands went on six months after its peace, a bomber
    // squadron turned up on the equator, and a refitted carrier escort kept its old ships. The enemy may now take a
    // player's order of peace in the same skip, and a peace ends the war's twins (AI/warAndPeace.js); a lost place is
    // no lng 0, lat 0 (runtime/gameState.js finiteOrNull, runtime/unitMotion.js stepToward, AI/frontTurn.js
    // applyFrontUnitChanges); a strength op carries a refit's new composition (runtime/gameState.js normalizeUnitOp).
    id: "2026-11-peace-holds-fleets-refit",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Peace that holds, fleets that refit",
        items: [
          "When the enemy accepts your offer of peace in the same time skip that you made it, the war ends there and then, along with any second record of the same war.",
          "Aircraft and other forces whose destination was lost stay where they are instead of heading for the equator in the middle of the ocean, and no longer vanish from the map.",
          "A fleet refitted with new ships now lists its new ships when you click on it.",
        ],
      },
    ],
  },
  {
    // A player's 1973 save (2026-11-08): the fall of Saigon carried the Vietnam War's end and was refused as fighting
    // in a war already ended (AI/nativeWarLedger.js); the US player's own offer of peace was answered twice with the
    // war's end and both were refused (AI/playersWarsHold.js); the US withdrawal and the Khmer Rouge sieges were told as
    // history with no records (the war ledger's rules, AI/gameplay.js). And the owner's fallback log (2026-11-04): a
    // refused skip asked again was refused for want of a request (AI/requestBudget.js keepForRefusedSkip).
    id: "2026-11-wars-follow-the-story",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Wars end on the map when the story ends them",
        items: [
          "A war whose last battle ends it, such as a capital falling, now ends in the game too, instead of going on with its front still open.",
          "When you have offered peace and the other side ends the war in a time skip, your offer is accepted on its own terms instead of being thrown away.",
          "A country the story pulls out of a war now leaves it, so its troops stop fighting on the map, and events follow the game's own wars where they have parted from real history.",
          "A time skip the AI service refuses is asked again even when few requests are left for it, instead of ending in the stand-in events.",
        ],
      },
    ],
  },
  {
    // The owner, 2026-11-09: "the dont play music wind up when entering a game that is open is broken because if you
    // have an open game but then switch games it still doesnt do the wind up" (runtime/ambientMusic.js
    // reopensDrawnGame: only the game drawn last, and only when it is the one being opened; GameUI/main.jsx asks with
    // the game the library announced, gameLoadingScreen.jsx `opening`). A player, the same day: "in the Beta version,
    // every time I open a game, 'Translating to Arabic...' appears and never disappears" (runtime/translationModel.js:
    // every request to the worker ends, a dead worker is replaced, three minutes of silence give up; the worker answers
    // every load; translator.js: the pill only while the queue runs). Dated with the 2.5 release it is told in.
    id: "2026-11-music-and-translation-fixes",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Opening music and translation fixes",
        items: [
          "Opening another game than the one you had open plays the opening music’s build-up again: only going back into the game you left skips it.",
          "The “Translating to…” notice no longer stays on the screen for good when the translation model cannot start or stops answering: it goes once the translation is done or has given up, and says so when the model could not be loaded.",
        ],
      },
    ],
  },
  {
    // "lets find a way so people cant manually download scenarios from the workshop in github to inflate import counts"
    // (the owner, 2026-11-09). A post's first import on an install is reported to the import counter
    // (runtime/hubImportCount.js, tools/import-counter/worker.js): once per install, once a day per address, from the
    // game's own pages only. Downloads count nothing; what each post had is frozen as its starting number.
    id: "2026-11-imports-counted-in-game",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Import counts you can trust",
        items: [
          "A Community scenario's number of imports now counts the players who imported it in the game. Downloading its file from GitHub no longer adds to it.",
          "Every scenario keeps the number it had and counts on from there.",
          "The first time you import a scenario, the game tells our counter which one it was, and nothing that says who you are.",
        ],
      },
    ],
  },
  {
    // "bombing should be able to adjust the strike radius: smaller radii result in greater lethality, while larger
    // radii reduce the overall threat level" (the owner, 2026-11-09). runtime/fronts/airStrike.js strikeRadiusOf:
    // the bombs fall on a circle of the era's blast times the radius, each thing under them hit 1 / radius² as hard.
    // Then "make the bombing radius be a slider not buttons, and dont have it actually say how big it is, just the
    // visual circle" (the owner, 2026-11-09): a slider with no figure, the circle on the map the only measure of it.
    id: "2026-11-strike-radius",
    kind: "minor",
    date: "2026-11-09",
    channel: "beta",
    banners: [
      {
        title: "Set a bombing’s strike radius",
        items: [
          "Deploy Aircraft now has a slider for how wide a strike’s bombs fall.",
          "A tighter circle hits what is inside it much harder; a wider one reaches more, each a little less.",
          "No figure is given: the circle on the map grows and shrinks as you slide, and shows where the strike will fall and where it fell.",
        ],
      },
    ],
  },
  {
    // "make a major update annoucement for the whole ai optimization before I release it" (the owner, 2026-11-07).
    // It folds in the day's five minor notices, which had reached only the beta: time skips cost less (the prompt
    // budget, docs/prompt-budget.md: the cached opening, nothing sent twice, one-line digests, what the turn is about in
    // full, the history in tiers and its canon), related past events and older conversations kept on file
    // (AI/relatedEvents.js, AI/chatArchive.js), the AI setup's three choices (GameUI/apiSetupPrompt.jsx), My key has
    // no request limit (AI/requestBudget.js) and the limit on edited prompts (AI/promptGuidance.js). The savings: the
    // part of a skip a provider bills in full fell 39 to 54% on seven real saves, the whole request a median of 4%
    // (the free Gemini tier's request barely changed); the owner's words for it are "about half as much on providers
    // other than Gemini". The languages section recalls the 2026-11-06 work (Translate with my AI, scenario
    // languages, the 1,111-string sweep).
    id: "2026-11-ai-overhaul",
    kind: "major",
    date: "2026-11-07",
    channel: "beta",
    banners: [
      {
        theme: "aiOverhaul",
        scene: "skips",
        title: "Leaner Time Skips",
        subtitle: "Less to send, nothing forgotten",
        lead: "Time skips cost about half as much on providers other than Gemini (Claude, OpenAI, DeepSeek, Command Code and others), and long campaigns keep their history for good.",
        sections: [
          {
            heading: "Cheaper skips",
            icon: "gear",
            items: [
              "What never changes from skip to skip now opens the request, so after the first skip the AI service keeps it and charges much less for it.",
              "Nothing is sent twice, and older events go to the AI as one line each.",
              "On Gemini's free tier a request is about as large as before: the savings are on the other providers.",
            ],
          },
          {
            heading: "What the turn is about",
            icon: "eye",
            items: [
              "Each skip gives the AI in full your country, your neighbours, the countries most in the news or in dealings with you, every war and everything your orders name.",
              "The rest of the world goes in a line each, with its leader, its wars, its alliances and who holds its land.",
            ],
          },
          {
            heading: "A history that lasts",
            icon: "book",
            items: [
              "Your campaign's history is kept in tiers: the latest years in detail, older eras told more briefly.",
              "Treaties, deaths, changes of government and borders go into a record of facts that is never forgotten, however long the campaign runs.",
            ],
          },
        ],
      },
      {
        theme: "aiOverhaul",
        scene: "memory",
        title: "A Longer Memory",
        subtitle: "Old threads picked up again",
        lead: "The game now finds the past that matters to each turn, on your own device and with no extra AI requests.",
        sections: [
          {
            heading: "Related past events",
            icon: "star",
            items: [
              "A small model that ships with the game finds the old events closest to each skip's orders, wars and storylines, and shows the AI up to six of them.",
              "It is built in and always on, with nothing to download, and your events never leave your device for it.",
            ],
          },
          {
            heading: "Old diplomacy kept",
            icon: "people",
            items: [
              "A conversation untouched for over a game year and four time skips is kept on your device, and brought back when it matters to a skip, a leader's reply or the Advisor.",
              "What was agreed, promised or threatened in it always stays in view, so promises and grudges are never lost.",
            ],
          },
        ],
      },
      {
        theme: "aiOverhaul",
        scene: "setup",
        title: "Your AI, Your Way",
        subtitle: "Three choices and one switch",
        lead: "Setting up the AI is now three clear choices, and one switch tunes the game to a key without a request limit.",
        sections: [
          {
            heading: "Three ways to set up",
            icon: "gear",
            items: [
              "Gemini, the best free option.",
              "Command Code, recommended for the best quality: paste a key from its $10 GOAT plan and GLM 5.3 Flash is set up for you.",
              "Custom, for any provider and any model, or a model on your own computer.",
            ],
          },
          {
            heading: "My key has no request limit",
            icon: "plane",
            items: [
              "One switch at the top of Settings → AI → AI requests, for a paid key or a local model: My key has no request limit.",
              "Until you set it, My key has no request limit is on when your main AI provider is anything other than Gemini, and off for Gemini.",
              "With it on, the AI looks things up as it needs them: a time skip can use up to 8 requests, each sending less, and Background AI has no daily cap.",
              "It replaces Save AI requests and Unlimited requests. If you had Save AI requests off or Unlimited requests on, it is on. AI lookup functions are under Advanced.",
              "Setting up Command Code, or a model on your own computer, turns it on for you.",
            ],
          },
          {
            heading: "Edited prompts",
            icon: "note",
            items: [
              "An edited prompt passage can now be up to 20% longer than the built-in one. The Prompts tab counts each passage as you type, and Save waits until a passage that is too long is shortened or reset.",
              "A passage that was already longer, in a save, a scenario or an imported prompt pack, is never cut: the AI uses the built-in passage in its place until you shorten it, and the game tells you once.",
              "A scenario can switch on Bypass prompt length limit in its Prompts tab to keep longer passages. A new game started from it says first that it will use a lot more tokens than other scenarios.",
            ],
          },
          {
            heading: "In your language",
            icon: "book",
            items: [
              "The interface is in 36 languages, and 1,111 more of its lines are now translated.",
              "Translate with my AI, in Settings → General → Language, lets your own AI translate what the model on your device would.",
              "Scenarios can ship their own translations, made with your AI in the Workshop's Languages tab.",
            ],
          },
        ],
        button: "To the main menu",
      },
    ],
  },
  {
    // The owner, 2026-11-06: "when entering a game thats already opened ... dont do the whole music ramp up
    // thing. make it just go to the ingame music once your in" (runtime/ambientMusic.js reopensDrawnGame,
    // GameUI/main.jsx reopening).
    id: "2026-11-straight-back-into-the-music",
    kind: "minor",
    date: "2026-11-06",
    channel: "beta",
    banners: [
      {
        title: "Straight back into the game’s music",
        items: [
          "Going back into a game you already opened this session skips the opening music’s build-up: the game’s own music starts as soon as you are in.",
        ],
      },
    ],
  },
  {
    // MapLibre 6.16 with the game's own changes (Open-Historia/maplibre-gl-js, OPEN-HISTORIA.md): placement paced, sources
    // sharing their tile walks, clipping masks kept, tiles stored compactly. Measured on the production builds with the CPU
    // slowed 6x: panning 24 to 46 fps with terrain, 29 to 49 without; memory 3.1 GB to 1.9 GB. The land mask waits until the
    // map has stayed put (FrontLayers.jsx). On phones the browser's backdrop blur held the map to half its frame rate whatever
    // its strength, so the map paints the glass itself (Map/frostedPanels.js): 52 to 88 fps on the owner's phone.
    id: "2026-11-smoother-lighter-map",
    kind: "minor",
    date: "2026-11-06",
    channel: "beta",
    banners: [
      {
        title: "A smoother, lighter map",
        items: [
          "On modest computers the map now moves about twice as smoothly as you drag it around, with 3D terrain on or off, and battles replay more smoothly too.",
          "On phones the map now moves much more smoothly as you drag and pinch it, with the same frosted panels over it.",
          "On phones, country names on the far side of the globe no longer show through it.",
          "On a computer the game now uses over a third less memory with a big map open, and on a phone a little less.",
          "The map no longer catches for a moment when you let go of it near a war, and small, slow moves run without stutter.",
          "The map looks the same, though a few labels may sit a little differently, and while you move one can take a moment to appear.",
        ],
      },
    ],
  },
  {
    // A sweep for the text players read that no language pack held (2026-11-06): the update notices' lines, the
    // refusals and messages modules return (War Room, fleets, Workshop imports, shared games, a stopped skip), the
    // browser's own confirm() and alert() boxes (runtime/nativeDialogs.js) and the desktop app's menus and dialogs
    // (electron/uiWords.cjs). scripts/i18n/extractStrings.mjs now reads them, so the catalog test guards them.
    id: "2026-11-more-translated",
    kind: "minor",
    date: "2026-11-06",
    channel: "beta",
    banners: [
      {
        title: "More of the game in your language",
        items: [
          "Much more of the game is now translated: the update notices and their history, what the War Room and your fleets answer, the Workshop's imports and border check, joining a shared game, and why a time skip stopped.",
          "The boxes that ask you to confirm something, or tell you something went wrong, are in your language too.",
          "On the desktop app, the right-click menu and the box shown when the game's page stops are translated as well.",
        ],
      },
    ],
  },
  {
    // "add a feature to ship high quality api generated language packs with scenarios" (the owner, 2026-11-06):
    // scenario.languages (server/scenarioLanguages.js), the Workshop's Languages tab (ScenarioLanguagesPanel.jsx),
    // read first in a game (translator.js setScenarioLanguagePack).
    id: "2026-11-scenario-languages",
    kind: "minor",
    date: "2026-11-06",
    channel: "beta",
    banners: [
      {
        title: "Scenarios in your language",
        items: [
          "A scenario can now ship its own text translated: its name and description, its countries, regions and cities, its events and its politics.",
          "Scenario makers: open a scenario's Languages tab, pick the languages and press Generate. Your AI translates it all in a few large requests, and next time only what is new or changed.",
          "When a scenario has a translation for your language, you read it first, with no request of yours and no translation model.",
        ],
      },
    ],
  },
  {
    // "add an toggle to do translation with your api (still must require downloading the translation model, this
    // option exists if they are unhappy with the models quality)" (the owner, 2026-11-06): runtime/aiTranslation.js,
    // Settings → General → Language.
    id: "2026-11-translate-with-my-ai",
    kind: "minor",
    date: "2026-11-06",
    channel: "beta",
    banners: [
      {
        title: "Translate with your own AI",
        items: [
          "Languages with a translation model have a new switch in Settings → General → Language: Translate with my AI. Turned on, your AI provider translates what the model on this device would, in a few large requests that count against your AI requests. The model is still downloaded, and takes over whenever your AI does not answer.",
        ],
      },
    ],
  },
  {
    // A player's report (2026-11-06, 1836 France): every time skip fell back to the stand-in events, "Storyline
    // storyline-fr-franchise-1836 lowers pressure by 47 point(s), but its linked event(s) contain escalation/failure
    // cues": reforms that passed over a bloc that "rejects" them. The check read the events for words; "dont do
    // keywording its super unreliable" (the owner, 2026-11-06), so it is gone (AI/nativeWorldDirector.js).
    id: "2026-11-storyline-pressure-held",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Easing storylines no longer cost a time skip",
        items: [
          "A time skip that eases a storyline's pressure is no longer thrown away for the stand-in events because of the words in its events: the pressure the skip gives it stands.",
        ],
      },
    ],
  },
  {
    // "the hello welcome introduction switches languages about 2 times too fast. also it should fade out the last
    // language and fade in the new one" (the owner, 2026-11-06, of the native app), then: "make the greeting thing on
    // the electron apps be the same as on native": a greeting every 4.4 s, 0.6 s in and 0.6 s out (FirstSetup.jsx).
    id: "2026-11-slower-welcome",
    kind: "minor",
    date: "2026-11-06",
    channel: "beta",
    banners: [
      {
        title: "A slower welcome",
        items: [
          "The first-time setup's greeting now stays on each language for about four seconds, and fades one out before the next fades in.",
        ],
      },
    ],
  },
  {
    // The owner's file, 2026-11-06: "add this as an ingame song", then "for this one dont actually flatten the
    // loudness, let it be" (runtime/ambientMusic.js aKindOfHope, no `loud` table; public/audio/CREDITS.txt).
    id: "2026-11-a-kind-of-hope",
    kind: "minor",
    date: "2026-11-06",
    channel: "beta",
    banners: [
      {
        title: "A new song in a game",
        items: [
          "“A Kind Of Hope” by Scott Buckley now plays in a game, in turn with the others, as it was recorded.",
        ],
      },
    ],
  },
  {
    // A player's log, 2026-11-06 (round 637, desktop beta): time skips refused by Gemini as sent, 400 "Request contains an
    // invalid argument", each to the stand-in events (AI/main.jsx geminiFunctionCallRefusals); every restore point refused
    // by the server as too large (runtime/restorePointBudget.js); the world city list served as the app's page on the
    // desktop (server.js MAP_ASSETS_DIR); a landless State of Israel raised at its own name every skip (gameplay.js
    // raiseMissingCombatants); the Advisor's actions lost to a list closed over an open object
    // (GameUI/advisorBlocks.js closeObjectsBeforeList); and a third of the log one font warning per letter.
    id: "2026-11-long-campaign-fixes",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Fixes for long campaigns",
        items: [
          "A time skip Gemini refuses in the form it was asked is asked again at once in the other form, instead of ending in the stand-in events.",
          "Long campaigns keep their restore points: the oldest are let go once the archive grows too large to save, so undo keeps working.",
          "On the desktop app, the time skip can find towns from the world's city list again when it places forces.",
          "A country at war with no land left is no longer sent an army it has nowhere to stand.",
          "The Advisor's suggested actions are no longer lost when its list of them is closed one bracket short.",
        ],
      },
    ],
  },
  {
    // "I ordered my spy to assassinate head of state it succeed but nothing happened he still alive" (a player's
    // report, 2026-11-06): the skip was told only that the operation succeeded, wrote the death, and left the record's
    // leader in office. AI/covertOperationsDirective.js now says the target is dead and that the same event carries
    // the change of leader.
    id: "2026-11-assassinations-take-effect",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Assassinations take effect",
        items: [
          "A leader your agents assassinate is now gone for good: a successor takes their office in the same event.",
        ],
      },
    ],
  },
  {
    // Opus-MT en-bat (Latvian, Lithuanian), en-sk, en-et, en-el, en-he, en-ga, en-mt and en-gmq (Swedish), converted
    // for the game from Helsinki-NLP's models (none had a Transformers.js copy) and tried on the game's own kind of
    // text, 2026-11-06. Nobody publishes them on Hugging Face: they are read from the scenario repository's
    // translation-models branch (runtime/translationModels.js MIRROR, modelSources).
    id: "2026-11-nine-languages",
    kind: "minor",
    date: "2026-11-06",
    channel: "beta",
    banners: [
      {
        title: "Translation in nine more languages",
        items: [
          "You can now play in Latvian, Lithuanian, Slovak, Estonian, Greek, Hebrew, Irish and Maltese: a translation model, downloaded once, translates the game on your device.",
          "In Swedish, a translation model on your device now also translates the names and descriptions of scenarios and maps.",
        ],
      },
    ],
  },
  {
    // "get rid of this and instead have the country send you a message requesting assistance and the buttons appear
    // there. it should not explain what happens if you choose each option as that breaks immersion" (the owner,
    // 2026-11-06): the card over the map is gone; the ally that was attacked asks in a message (AI/gameplay.js) and
    // is answered under it (GameUI/warAndPeace.jsx CallToArmsCard).
    id: "2026-11-calls-to-arms-by-message",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Calls to arms come by message",
        items: [
          "An ally that is attacked now writes to you itself, and you answer it in the chat.",
        ],
      },
    ],
  },
  {
    // "it doesnt look like missile strikes actually ever happen despite the feature technically existing" / "make story
    // events be able to do strikes" (the owner, 2026-11-05): a strike was a battlefield line only (frontOrders), read
    // with Fronts on and a war under way. Events now carry their own (impacts.strikes), placed by frontTurn.js
    // placeStrikes and kept for the map whatever the battlefields do.
    id: "2026-11-strikes-on-the-map",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Missile strikes on the map",
        items: [
          "Missile launches and bombing runs the story tells of are now drawn on the map in every game, not only on a battlefield.",
        ],
      },
    ],
  },  {
    // "while scrolling, sometimes some ui elements trail behind for some reason creating a really wierd effect" (the
    // owner, 2026-11-05): a wheel scroll moved lists under a still cursor, and every row and button that passed under
    // it lit up and eased back out (styles.css control transitions). runtime/scrollHoverFreeze.js holds hover still
    // while a list scrolls; the menu cards' badges lost a blur that lagged their card.
    id: "2026-11-smoother-scrolling",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Smoother scrolling",
        items: [
          "Rows and buttons in the menu, Settings and other lists no longer light up and trail behind as they scroll past the cursor.",
        ],
      },
    ],
  },
  {
    // The HUD's glass and its buttons take the theme (runtime/uiTheme.js --oh-hud-bg…, --oh-ui-glass-*; the owner's
    // screenshots of the dock, date widget, map-mode switch and top bar, 2026-11-06). The translation model never
    // downloaded on Android: the app's http origin has no Cache Storage, so it is kept in IndexedDB
    // there (runtime/modelStore.js; a player's report, Arabic, Android stable #26).
    id: "2026-11-hud-themes",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Themed map controls",
        items: [
          "Your theme now colours the controls over the map too: the menu button, the top bar and Exit Game, the date, the dock, search, the Advisor button and the Political and Diplomatic switch.",
          "On Android, the translation model for your language downloads again. It failed every time before.",
        ],
      },
    ],
  },
  {
    // Opus-MT en-cs and en-fi (runtime/translationModels.js): tried on the game's own kind of text, 2026-11-05.
    // Latvian and Slovene had no model that read right (en-mul) or that the browser can fetch (en-bat, en-sla).
    id: "2026-11-czech-finnish",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Czech and Finnish",
        items: [
          "You can now play in Czech and Finnish: a translation model, downloaded once, translates the game on your device.",
        ],
      },
    ],
  },
  {
    // The interface themes (runtime/uiTheme.js, kernely's PR #955) reach the main menu (libraryBar.jsx), the popups
    // and the translation prompt; the first-time setup (GameUI/FirstSetup.jsx) asks for a language and a theme before
    // the vault door; the language changes where the player is (runtime/translator.js switchLanguage), a language
    // with a model only after its download, and no translation is an AI request; the Advisor's box lost its
    // placeholder and holds the microphone (AdvisorMic.jsx). The owner, 2026-11-05.
    id: "2026-11-themes",
    kind: "major",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        theme: "themes",
        scene: "palettes",
        title: "Themes",
        subtitle: "The game in your colours",
        lead: "Choose one of five palettes or mix your own, and the whole interface follows: the main menu, Settings, the panels and the popups.",
        sections: [
          {
            heading: "Five palettes",
            icon: "palette",
            items: [
              "Midnight Navy, Graphite, Forest, Oxblood and Sepia, or the original look.",
              "Or mix your own from a background, a surface and an accent colour.",
            ],
          },
          {
            heading: "Everywhere you look",
            icon: "star",
            items: [
              "The main menu, Settings, the Advisor, Diplomacy, Events and the popups all take your theme.",
              "Map, country and party colours never change, so they still mean what they did.",
            ],
          },
          {
            heading: "Where to find it",
            icon: "gear",
            items: [
              "Settings → General → Interface appearance, and in the first-time setup.",
            ],
          },
        ],
      },
      {
        theme: "themes",
        scene: "welcome",
        title: "Hello, in your language",
        subtitle: "A first-time setup",
        lead: "The first time the game opens it greets you in many languages, then asks for your language and your theme before the vault door.",
        sections: [
          {
            heading: "Your language",
            icon: "people",
            items: [
              "Changing the language in Settings now happens where you are, without going back to the main menu.",
              "Where a language needs its translation model, the game asks to download it once. Say no and the game stays in English.",
              "Translation never uses AI requests any more.",
            ],
          },
          {
            heading: "A cleaner Advisor",
            icon: "note",
            items: [
              "The message box no longer has words in it, and the microphone sits inside it.",
              "Start typing and the microphone steps aside.",
            ],
          },
        ],
        button: "Make it yours",
      },
    ],
  },
  {
    // MapLibre never kept a tile's painted terrain between frames once there were two stacks of layers: it does now,
    // ended by what changes it (Map/terrainCaches.js). Clipping masks are kept while the tiles are the same
    // (Map/clippingMasks.js), sources share what they work out (Map/sourceCaches.js), and the idle pulse asks the
    // world each whole-map question once and lets the map draw between its stages (runtime/worldLookups.js).
    // Every pixel and every prompt checked identical; on the owner's phone the pulse's freeze fell from 1.6 s to 0.45 s.
    // (Those three files have since become the game's own MapLibre: 2026-11-smoother-lighter-map.)
    id: "2026-11-less-for-the-gpu",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Less work for your graphics card",
        items: [
          "With 3D terrain on, the map now takes about a quarter of the graphics work it did while you look around it, so it runs smoother and cooler, above all on computers with modest graphics.",
          "Pinching to zoom on a phone stutters less.",
          "The freeze you could feel when a country was deciding whether to write to you is about a quarter as long, and the map keeps moving through most of it.",
          "The map looks just as it did: only the work behind it has changed.",
        ],
      },
    ],
  },
  {
    // The translator's on-device model (runtime/translationModels.js, translationWorker.js): Opus-MT for ar de es fr
    // id it nl pt ru zh (and da hu ro, which have no pack), downloaded once after the player says yes; the AI keeps
    // every other language and whatever the model's answer was refused for. The owner, 2026-11-05.
    id: "2026-11-translation-model",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Translation without AI requests",
        items: [
          "In German, French, Spanish, Italian, Portuguese, Dutch, Russian, Chinese, Arabic and Indonesian, names and descriptions a scenario adds can now be translated on your device by a model downloaded once, instead of by your AI model. The game asks before it downloads.",
        ],
      },
    ],
  },
  {
    // "A file downloaded by everyone who downloads the main app, a different file for the beta app ... only downloaded
    // once when the app is installed or when people update to this update and never again" (the owner, 2026-11-04).
    // The app shells do it (electron/appFile.cjs, mobile/android .../AppFile.java); the page and the website never do.
    id: "2026-11-install-count",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Counting installs",
        items: [
          "The app now downloads one small file from GitHub once, after it is installed or updated, so we can count how many people install it. Nothing about you is sent with it.",
        ],
      },
    ],
  },
  {
    // Two chats the owner sent, 2026-11-04: a "Meccan Alliance" condemnation of Iran shown twice, as Iran's own words,
    // and a "GSSTO" ultimatum to Tokyo and Toronto shown as Japan's. A chat's first line is said by whom the skip named
    // (AI/chatSpeaker.js), and a line the same sender just said is not added again (AI/chatFold.js).
    id: "2026-11-chat-opener-speaker",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Who wrote to you",
        items: [
          "A letter an alliance or organisation sends you is shown under its own name, no longer as the words of a country it is writing to.",
          "A country that writes first in a chat is added to that chat if it was not in it.",
          "The same letter no longer appears twice in a row in a chat.",
        ],
      },
    ],
  },
  {
    // The Advisor's microphone (GameUI/AdvisorMic.jsx, runtime/speechInput.js): the browser's or the phone's own
    // recogniser where there is one; in the desktop app Windows' or macOS's own (electron/speechSystem.cjs), and
    // Whisper base (80 MB) on the device where that cannot listen and on Linux. No AI request.
    id: "2026-11-advisor-microphone",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Speak to your advisor",
        items: [
          "The Advisor's input bar has a microphone beside Send. Press it and speak: what you say appears in the box, and it sends itself once you have been quiet for 3 seconds. Press it again to stop without sending.",
          "It costs no AI requests. In the desktop app, Windows or macOS recognises the speech itself; where it cannot, and on Linux, a speech model downloaded once does it on your computer.",
        ],
      },
    ],
  },
  {
    // Military power counts the men in full, each soldier's worth raised to the scenario's importance of technology
    // (runtime/militaryPower.js, warSettings.technologyWeight; the Wars feature's field); the owner's ask, 2026-11-04.
    id: "2026-11-importance-of-technology",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Importance of technology",
        items: [
          "A country's military power now counts all the men it can put under arms, times what each of them is worth by its arms, training and funding.",
          "Scenario authors set how much better arms outweigh more men in the scenario editor, under Wars in the Features tab. Left empty it is configured for the modern world; lower it for a world where numbers decided wars.",
        ],
      },
    ],
  },
  {
    // A post imported before (kept by post number in ui-settings `hubImported`, server/hubImported.js), or one the
    // library holds, is downloaded from its uncounted update copy (runtime/hubPosts.js downloadHubScenario); a post
    // with no update copy yet still counts. The owner's ask, 2026-11-04.
    id: "2026-11-reimports-not-imports",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Importing again is not an import",
        items: [
          "Importing a Community scenario you have imported before, even one you have since deleted, no longer adds to its number of imports.",
        ],
      },
    ],
  },
  {
    // The Wars feature's Pace of an advance setting removed: every game advances at the built-in pace (AI/frontsGate.js
    // frontsPace); the owner's ask, 2026-11-04.
    id: "2026-11-one-advance-pace",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Advances at one pace",
        items: [
          "The Wars feature no longer has a Pace of an advance setting. Troops in every game advance at the built-in pace, including games and scenarios that had changed it.",
        ],
      },
    ],
  },
  {
    // "When map looping is disabled in a scenario, you shouldn't be able to continue infinitely anyway", and the Third
    // Great Ninja War's picture (freeform, ±72°) showed empty ground past its top and bottom. The camera's bounds had
    // infinite longitudes, which switched off MapLibre's one-world hold, and the square's ±85° for every picture
    // (Map/cameraBounds.js). The owner, 2026-11-05: all custom basemaps, not just freeform ones.
    id: "2026-11-map-edges",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "The map stops at its edges",
        items: [
          "A scenario drawn on its own picture now stops at the picture's edges: you can no longer pan or zoom out past its top and bottom.",
          "With map looping turned off, the map now stops at its left and right edges instead of going on for ever.",
        ],
      },
    ],
  },
  {
    // An annexed Tunisia stayed in its own colour and name on the map though a click said its land was Italy's: the
    // player's forces at home (a battlefield standing in peace) kept listing its regions as "taken in name only", which
    // nothing standing ever finishes (runtime/fronts/battle.js readRegions; Map/frontOwnership.js drawnOwnersOf).
    // A player's report, 2026-11-05.
    id: "2026-11-annexed-land-on-the-map",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Annexed land on the map",
        items: [
          "A country you annex while your forces are built up at home now takes your colour and name on the map at once, instead of keeping its own. A game where this happened is drawn right as soon as it is opened.",
        ],
      },
    ],
  },
  {
    // The skip's build-up line was written `home: X~X~...`; Poland's ordered build-up came back with no line at all
    // and nobody was called up. The line now names the player (AI/frontPrompt.js playerRule). A player's report, 2026-11-05.
    id: "2026-11-build-up-line-named",
    kind: "minor",
    date: "2026-11-05",
    channel: "beta",
    banners: [
      {
        title: "Build-ups you order",
        items: [
          "A time skip is now told your own country's name in the line that calls up your forces at home, so a build-up you order is called up more reliably.",
        ],
      },
    ],
  },
  {
    // A Mac report, 2026-11-04: the app "opens then immediately closes". The packed Mac build starts as far as its
    // window in a simulated run; what is left to it is said and logged now (electron/main.cjs app.alreadyRunning,
    // window.shown, the system and folder in app.files, updater.relaunch; a launch update from a translocated copy waits for the next start; server.js EADDRINUSE through __ohFatal) and an Intel Mac's banner
    // download is its own zip (server/desktopDownload.js).
    id: "2026-11-mac-opening",
    kind: "minor",
    date: "2026-11-04",
    channel: "beta",
    banners: [
      {
        title: "Opening the game on a Mac",
        items: [
          "If you open the game from where you downloaded it rather than from Applications, an update it finds as it opens is installed the next time you open it, and the game opens straight away instead of restarting.",
          "Clicking the game in the Dock while it is running brings its window forward.",
          "On an Intel Mac, the download the update banner offers is the one built for Intel Macs.",
          "If the game cannot start because the connection it uses on your computer is taken, it says so instead of closing without a word.",
        ],
      },
    ],
  },
  {
    id: "2026-11-picture-edges-and-strike-targets",
    kind: "minor",
    date: "2026-11-04",
    channel: "beta",
    banners: [
      {
        title: "Map pictures keep their edges",
        items: [
          "A picture you add to a scenario's maps in the Workshop now keeps the edges its setup gave it, Q-BAM's exact ones included, so it stays lined up with the coastlines in the Workshop and in the game.",
        ],
      },
      {
        title: "Strike targets by name",
        items: [
          "In the War Room, an air strike sent at troops names the town nearest them plainly, without \"city:\" in front of it.",
        ],
      },
    ],
  },
  {
    // The province outline reads no feature-state on a map without region types, so a tile that loads applies the
    // regions' state to its fill alone (Map/provinceOutlineStyle.js); a playing paints and writes only what a frame
    // changes (Map/frontPaint.js unlessUnchanged, writeFrontField); MapLibre's worker drops its spare copies of the
    // regions file (Map/regionsSourceMemory.js) and the border worker keeps its segments as typed-array rows
    // (vnext/politicalBoundaryTopology.js SegmentTable): 2.35 GB to 1.97 GB on the modern world (2026-11-04).
    id: "2026-11-smoother-zooming",
    kind: "minor",
    date: "2026-11-04",
    channel: "beta",
    banners: [
      {
        title: "Smoother zooming and battles",
        items: [
          "Zooming in and out brings in new map detail with shorter pauses on most maps, above all on slower computers and phones.",
          "When a turn lands, its battles play out on the map about twice as smoothly, above all on slower computers and phones.",
          "A game on a large map, like the modern world, needs about a sixth less memory, so it is less likely to run short on computers and phones with little to spare.",
          "The map looks just as it did: only the work behind it has changed.",
        ],
      },
    ],
  },
  {
    // Troops taken off a battlefield far from the sea were refused a ship ("no sea is near where it would set out")
    // whenever they stood more than a day's march inland: now they go overland to a port of their country's on
    // their way (runtime/fronts/engine.js departTransport, transports.js departuresFor). A player's report, 2026-11-04.
    id: "2026-11-ships-from-ports",
    kind: "minor",
    date: "2026-11-04",
    channel: "beta",
    banners: [
      {
        title: "Troops sail from a port",
        items: [
          "Troops you send by sea from the War Room no longer have to stand by the coast: they go overland to one of your ports on their way, and sail from there.",
          "A transport that cannot set out because your country has no navy or no air arm now says so.",
        ],
      },
    ],
  },
  {
    // The War Room's Aircraft key counted only air units on the map, never a front's air arm (GameUI/warRoom.jsx
    // airUnitsOf given the whole world); the owner's report, 2026-11-04.
    id: "2026-11-aircraft-key",
    kind: "minor",
    date: "2026-11-04",
    channel: "beta",
    banners: [
      {
        title: "The Aircraft key works",
        items: [
          "In the War Room, the Aircraft key is no longer greyed out for a country whose only aircraft are the ones flying over its fronts: those can be sent to strike now.",
        ],
      },
    ],
  },
  {
    // The 3D terrain's exaggeration halved, 15 to 7.5 (Map/World.jsx); the owner's ask, 2026-11-03.
    id: "2026-11-gentler-terrain",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Gentler 3D terrain",
        items: [
          "Mountains and valleys on the 3D terrain now rise half as high as before.",
        ],
      },
    ],
  },
  {
    // The display mode setting and tidier game cards (a contributor's PR #935, with its review fixes).
    id: "2026-11-display-mode",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Windowed, maximized or fullscreen",
        items: [
          "In the desktop app, Settings → Display now chooses how the game's window is shown: in a window, maximized, or fullscreen, and remembers it for next time.",
          "Game cards show their date in your language, and long save names fit on the card.",
          "A game's Archive button has moved into its card's menu.",
        ],
      },
    ],
  },
  {
    // A contributor's PR #942, trimmed to the map card's button (GameUI/rostraOpen.js, opening Search), the dock's
    // phone and flags for full official names (resolvePolityFlag); the owner's choice, 2026-11-03.
    id: "2026-11-rostra-check-in",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Check in Rostra from the map",
        items: [
          "A region's card has Check in Rostra, which opens Rostra's Search on that country. Its posts load when you press Refresh there.",
          "Rostra's button is now a phone.",
          "Posts by countries known by their full names, such as the French Republic, show their national flags.",
        ],
      },
    ],
  },
  {
    // Rostra's Search tab (Listen in, back inside Rostra: GameUI/rostraSearch.jsx, runtime/placeFeed.js, the placeFeed
    // task), the leader's polls (runtime/socialFeed.js, the skip's pollResults) and the box behind the pen; the
    // owner's ask, 2026-11-03.
    id: "2026-11-rostra-search-polls",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Rostra: Search and polls",
        items: [
          "Rostra's Search tab finds any country or region and shows what ordinary people there are posting today. Each new place is one AI request.",
          "Search opens on your own country, where the Your country tab was.",
          "Ask a poll as your country's leader: the public votes during the next time skip, and the poll then shows the results and the public's verdict.",
          "The box to write a post now opens from the pen at the top of Rostra.",
          "A feed with nothing on it says so and offers Refresh, which asks for the first posts by the people who make the news. It is one AI request.",
        ],
      },
    ],
  },
  {
    // thekernely's #936-#939 (Advisor contacts: runtime/advisorThreads.js; party authoring: countryEditorPolitical.js;
    // metadata-only diplomacy replies) with the review's fixes (2026-11-03).
    id: "2026-11-advisor-contacts",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Advisor contacts and party details",
        items: [
          "The Advisor panel can hold more people to write to: add an official with a position and a personality, or your country's head of state or head of government, and each keeps a conversation of its own.",
          "Only your chief advisor puts Actions and Projects into effect; the others advise.",
          "The Workshop and the Country Editor now edit each party's native name, ideology, seats, founding year and colour, and the legislature's size and next election, and check that seats and support add up.",
          "A leader's reply with no words is shown as the error it is, and one that only answers your peace offer still makes the peace.",
        ],
      },
    ],
  },
  {
    // An Update downloads the post's update copy, which the hub does not count (runtime/hubFiles.js updateCopyOf;
    // the hub's index `updates`); the owner's ask, 2026-11-03.
    id: "2026-11-updates-not-imports",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Updates are not imports",
        items: [
          "Updating a scenario you got from the Community tab, or suggesting changes to it, no longer adds to its number of imports: only importing it does.",
        ],
      },
    ],
  },
  {
    // Terrain matrices sent as 32-bit floats, battlefield pictures no longer handed to hidden layers, the land mask
    // read only where it is on the screen, and names not compared again on every idle (2026-11-03).
    id: "2026-11-lighter-map",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "A lighter map",
        items: [
          "Moving and zooming the map takes less work, so it runs smoother, above all on slower computers with 3D terrain on.",
          "Letting go of the map near a war brings a shorter hitch.",
          "The globe turning on its own uses far less of your computer, so laptops and phones stay cooler while you read.",
          "The map looks just as it did: only the work behind it has changed.",
        ],
      },
    ],
  },
  {
    // Gemini wrote every event's places as objects of their parts; the check failed the answer, its retry and the
    // skip (AI/eventPlaces.js placesAsWritten; a player's Android report, 2026-11-03).
    id: "2026-11-places-as-written",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Long time skips on Gemini",
        items: [
          "A time skip no longer fails and asks again when Gemini writes the places of its events in its own format, so a year-long skip takes one request and keeps every event it wrote.",
        ],
      },
    ],
  },
  {
    // The Workshop's GPU region layer drew a converted map's regions where they had been (Editor/regionDisplay.js
    // regionFrame), and the game's camera stopped at 80°S on a scenario's own map (Map/World.jsx maxBounds); both
    // on Avatar: Resurrection (the owner's report, 2026-11-03).
    id: "2026-11-converted-maps-line-up",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Converted maps line up",
        items: [
          "Converting a map to another projection in the Workshop now shows its regions where they went, on the redrawn picture, instead of where they were.",
          "On a scenario's own map the camera now reaches the southern edge; the last rows below 80°S were out of reach.",
        ],
      },
    ],
  },
  {
    // A branched scripted event set to "Let the AI write it" was taken for missing when the AI told it in words of its
    // own, and the engine wrote the author's instruction as the event (AI/worldDirection.js sharesParentContextAnchor,
    // withoutAsides; a player's report, 2026-11-03).
    id: "2026-11-scripted-events-in-ai-words",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Scripted events in the AI's words",
        items: [
          "A scripted event set to Let the AI write it is told in the AI's words again, instead of appearing as the instruction you wrote.",
          "When a time skip does leave one out, the copy written in its place leaves out your [bracketed] notes to the AI.",
        ],
      },
    ],
  },
  {
    // A model's war, client state, relation or agreement written inside an event is carried out; a skip's events are
    // sent with impacts required, so Gemini no longer leaves them off (AI/jumpAnswerShelves.js,
    // gameplaySchemas.js withEventImpacts; the owner's reports, 2026-11-03).
    id: "2026-11-changes-where-they-belong",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Wars and client states take effect",
        items: [
          "A war, a client state, a relation or an agreement that an AI model writes inside an event now takes effect, scripted events included, and a time skip on Gemini no longer leaves out the changes its events tell.",
        ],
      },
    ],
  },
  {
    // Peace on any terms (runtime/peaceTerms.js: annexed, cessions, puppet, conditions), forces built up through
    // actions and projects only, and the fixes after 0.0.112 (the owner, 2026-11-03).
    id: "2026-11-peace-on-any-terms",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Peace on any terms",
        items: [
          "A peace can annex the other country whole, hand over regions by name, or make one side the other's puppet state, protectorate or client state.",
          "Add any other condition to your terms in your own words, and the next time skip carries it out.",
          "Leaders and time skips offer and accept peace on these terms too.",
        ],
      },
      {
        title: "Forces and fixes",
        items: [
          "Forces are built up through your actions and projects: order a mobilisation and the time skip calls them up round your cities. The Build up forces button is gone.",
          "Forces built up in peace show on the map again.",
          "Military power counts how well a country's forces are armed, led and funded far more than how many they are, and a country waits for its rating instead of being ranked by its population.",
          "The country panel has one Politics tab again.",
          "The update banner no longer offers the build you have just installed.",
          "Major update notices come before minor ones.",
          "A time skip in a game that tracks political parties is one AI request again, and a skip that has to check its turn separately always keeps a request for it.",
        ],
      },
      {
        title: "Politics, advisors and the air",
        items: [
          "Politics is one record: each country's Political World now carries what the Politics card had, native party names, ideologies, roles, seats, the legislature and the next election, and turns keep it up.",
          "A country's leader is one person everywhere: Rostra and the AI name whoever holds the office now, as the country panel does, and a save's latest Politics reading brings its government with it.",
          "Your advisor knows your wars as your general staff would: every front's line, strength and latest fighting, your standing orders, how weary each side is and what is on the table for peace.",
          "Deploy Aircraft works with the air arm that flies over your fronts when you have no air unit of your own on the map.",
        ],
      },
    ],
  },
  {
    // "Scripted events don't work at all or have any effect, Geopolitical events don't happen anymore" (a player's
    // report, 2026-11-03): changes written on an event are put where they belong (AI/jumpAnswerShelves.js).
    id: "2026-11-events-take-effect",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Events change the world again",
        items: [
          "Territory changes, client states and treaties that a time skip writes into its events now take effect, scripted events included, where some AI models had them thrown away.",
        ],
      },
    ],
  },
  {
    // "antartica has this strange bug where there are triangles cut out of the climate zones" (the owner,
    // 2026-11-03): the season's tint is map tiles now (Map/seasonTintTiles.js).
    id: "2026-11-season-tint-tiles",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Seasons drawn whole",
        items: [
          "The colours of the seasons no longer have triangles cut out of them near Antarctica when 3D terrain is on.",
          "The country ranking shows every country's flag, including countries known by their official names.",
        ],
      },
    ],
  },
  {
    // Forces built up at home round the cities and moved in the War Room; troops march to the front from inside their
    // country; call-ups sized by the country (the owner, 2026-11-02: runtime/fronts/home.js, march.js).
    id: "2026-11-forces-at-home",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Forces at home",
        items: [
          "Build up forces from your own country's page: they gather round your cities, as many as your men, supplies, war weariness and mustering allow, and more come in over the weeks after.",
          "The War Room opens for them in peace: draw routes to move them through your own land, to a border or anywhere at home.",
          "Send them into another country's land and the war with it begins; those near its front fight there.",
          "Other countries build up their forces and station them on their borders too.",
        ],
      },
      {
        title: "Armies march to the front",
        items: [
          "New troops are called up inside their country, the deeper the thinner its people are spread, and march to the front.",
          "Armies move half again as fast through their own side's territory as through the enemy's.",
          "Deploying troops no longer asks how many: your country calls up as many as it can.",
        ],
      },
    ],
  },
  {
    // "fully conquouring an enemy should end the war" (the owner, 2026-11-03), after a player's war on the
    // protectorate they had made went on for two years (warAndPeace.js endConqueredWars, endWarsOnPuppets;
    // playersWarsHold.js).
    id: "2026-11-wars-end-when-won",
    kind: "minor",
    date: "2026-11-03",
    channel: "beta",
    banners: [
      {
        title: "Wars end when they are won",
        items: [
          "A war ends when one side is fully conquered, or becomes the other side's puppet.",
          "Ordering a war of yours to end now offers your enemy peace, each side keeping what it holds; their government answers in the next time skip.",
        ],
      },
    ],
  },
  {
    // "replace the listen in feature with a new button where the projects button was where it opens a social media
    // application ... things that happen on the social media should be in the time skip ai's (simulation agent)
    // context", "on beta add the projects menu as a tab in the actions menu", "make sure the social media feature is
    // disableable in the scenario editor" (the owner, 2026-11-02).
    id: "2026-11-rostra",
    kind: "major",
    date: "2026-11-02",
    channel: "beta",
    banners: [
      {
        theme: "rostra",
        scene: "feed",
        title: "Rostra",
        subtitle: "The world, in its own words",
        lead: "A social network for the world you play in. Read what leaders, generals, journalists and celebrities post as time passes, post as your country's leader, and quote anyone.",
        sections: [
          {
            heading: "The people who make the news",
            icon: "people",
            items: [
              "Heads of state, ministers, generals, journalists, analysts and business leaders post about what happens in each time skip.",
              "Now and then a celebrity or an ordinary person posts about something that has nothing to do with world affairs.",
            ],
          },
          {
            heading: "Your own voice",
            icon: "flag",
            items: [
              "Post as your country's leader from the box at the top of the feed. Posting costs no AI request.",
              "Quote any post: the post you quote is shown inside yours.",
            ],
          },
          {
            heading: "Words have consequences",
            icon: "eye",
            items: [
              "The next time skip reads your posts as your leader's public words: allies, rivals, markets and crowds answer them.",
              "Leaders and journalists quote you back, and the Mentions tab gathers every post that answers or names you.",
            ],
          },
          {
            heading: "Find your way",
            icon: "map",
            items: [
              "Rostra opens from the third button of the dock. Tabs show everything, your country, your mentions and your own posts.",
              "A scenario can switch social media off in its Features tab.",
            ],
          },
        ],
      },
      {
        theme: "rostra",
        scene: "desk",
        title: "Projects moves into Actions",
        subtitle: "And Listen in steps aside",
        lead: "Projects & Operations is now the second tab of the Actions panel, so its old button could make room for Rostra.",
        sections: [
          {
            heading: "Projects & Operations",
            icon: "book",
            items: [
              "Open Actions and choose the Projects tab: the board works just as it did.",
              "Your advisor's button to open the board now opens that tab.",
            ],
          },
          {
            heading: "Listen in",
            icon: "phone",
            items: [
              "The Listen in button on a region's card and a country's panel has been removed.",
              "Rostra takes its place and asks for no AI request of its own: its posts come with each time skip.",
            ],
          },
        ],
      },
    ],
  },
  {
    // "have it already contain that" (the owner, 2026-11-02): the skip writes the figures a war needs itself (warFiguresPrompt.js).
    id: "2026-11-war-figures-in-skip",
    kind: "minor",
    date: "2026-11-02",
    channel: "beta",
    banners: [
      {
        title: "A war costs no extra requests",
        items: [
          "A time skip that starts a war now works out the strength, people and economy of the countries in it in its own answer, instead of asking the AI for them after the turn.",
          "So a skip is one request on the turns a war begins too, which matters most on a free key, where requests are what runs out.",
        ],
      },
    ],
  },
  {
    // The Game Master reads a request for what it means; wars open in any language; typed text is not translated (2026-11-02).
    id: "2026-11-game-master-wars",
    kind: "minor",
    date: "2026-11-02",
    channel: "beta",
    banners: [
      {
        title: "The Game Master does what you ask",
        items: [
          "The Game Master no longer turns down a declaration of war over its wording: a war you ask for is made, in any language.",
          "What a request leaves unsaid, such as who fights in a battle or which war an event belongs to, the game now works out itself instead of asking the AI again.",
          "When part of a request cannot be made, such as a war with a country that does not exist, the preview says so plainly and shows the rest.",
          "Wars that break out in a time skip are no longer lost when its events are written in a language other than English.",
          "Your orders and the Game Master's preview are no longer changed by the translation of the game's interface.",
        ],
      },
    ],
  },
  {
    // "add camera controls (press shift to tilt or turn) to beta" (the owner, 2026-11-02): as the native app has them.
    id: "2026-11-shift-to-turn",
    kind: "minor",
    date: "2026-11-02",
    channel: "beta",
    banners: [
      {
        title: "Hold Shift to turn and tilt",
        items: [
          "On a trackpad, dragging with two fingers now zooms the map, as pinching does.",
          "Hold Shift while you drag with two fingers to turn and tilt the map: sideways turns it, up and down tilts it.",
          "A right-button drag still turns and tilts the map, Shift with the arrow keys still does too, and Shift with a mouse wheel zooms in finer steps.",
        ],
      },
      {
        // "remove the context window ai setting from the settings" (the owner, 2026-11-02).
        title: "One AI setting fewer",
        items: [
          "Settings → AI no longer has a Context window field for each model.",
          "The game still learns how much a model can take from the model's own refusals, and tries it again by itself after a while.",
        ],
      },
    ],
  },
  {
    // The website's entry screen ("Enter Open Historia") removed: the demo notice comes up over the game (2026-11-02).
    id: "2026-11-straight-into-the-demo",
    kind: "minor",
    date: "2026-11-02",
    channel: "beta",
    banners: [
      {
        title: "Straight into the demo",
        items: [
          "On the website, Play the demo now opens the game itself: the entry page that stood in front of it is gone.",
          "The note that the browser version is a demo comes up over the game instead, once a visit.",
        ],
      },
    ],
  },
  {
    // A turn no longer reads the whole map for patrols it does not have, the land war reads it off the page, and the
    // map's names and catalog are not worked out twice as a game opens (2026-11-02).
    id: "2026-11-faster-turns",
    kind: "minor",
    date: "2026-11-02",
    channel: "beta",
    banners: [
      {
        title: "Faster games and turns",
        items: [
          "Games open sooner: the borders and country names come up earlier, above all on large maps.",
          "Turns end sooner, and the pauses as each one finishes are about half as long.",
          "A turn that draws a new battlefield no longer holds up the screen while it reads the map.",
          "Nothing about how the game plays has changed: only the work behind it.",
        ],
      },
    ],
  },
  {
    // Terrain and front work kept instead of redone each frame, and borders worked out off the page (2026-11-02).
    id: "2026-11-smoother-map",
    kind: "minor",
    date: "2026-11-02",
    channel: "beta",
    banners: [
      {
        title: "A smoother map",
        items: [
          "Moving, zooming and turning the map is far smoother, above all with 3D terrain on and wars on the map.",
          "Slower computers gain the most.",
          "The freeze of a few seconds that could strike mid-game, as a country got ready to write to you, is now a brief hitch at most.",
          "The map looks just as it did: only the work behind it has changed.",
        ],
      },
    ],
  },
  {
    // "in features rename the fronts section to wars and make it so you can toggle fronts, air troops, and navies for a
    // scenario", "make it so in the war room you can Deploy Aircraft", "make it so they can be intercepted and if they
    // are, the "fighters" in the air unit have a simulated battle" (the owner, 2026-11-01).
    id: "2026-11-deploy-aircraft",
    kind: "major",
    date: "2026-11-01",
    channel: "beta",
    banners: [
      {
        theme: "airRaid",
        title: "Deploy Aircraft",
        subtitle: "Wars, part by part",
        lead: "Send your air units to bomb the enemy's troops, the things they have built, or their cities, and watch for the fighters that rise to meet them. And a scenario now chooses which parts of war it has.",
        sections: [
          {
            heading: "Deploy Aircraft",
            icon: "plane",
            items: [
              "In the War Room, the Aircraft key beside Deploy: pick one of your air units, choose troops, a structure or a city, and click it on the map.",
              "The strike flies when time next passes. The ring on the map shows where its bombs will fall.",
            ],
          },
          {
            heading: "Intercepted",
            icon: "swords",
            items: [
              "The enemy's air units within reach may find the raid and rise against it. Then the fighters of both sides fight it out.",
              "What is left decides it: the bombers get through, get through in part, or turn back. Both sides lose aircraft.",
            ],
          },
          {
            heading: "What the bombs do",
            icon: "flag",
            items: [
              "Troops under the bombs lose strength, dug-in troops less. Your own troops under them are hit too.",
              "A structure is damaged or destroyed. A city loses people and economy, and its country grows wearier of the war.",
            ],
          },
          {
            heading: "Told and counted",
            icon: "book",
            items: [
              "The story is told each strike as it happened, the War Room shows what came of it, and the map plays the raid.",
              "Countries know the air war in their war stats, and their diplomacy weighs it.",
            ],
          },
          {
            heading: "Wars, part by part",
            icon: "gear",
            items: [
              "In a scenario's Features, Fronts is now Wars, with a switch each for Fronts, Air units and Navies.",
              "Switched off, that part of war is gone from the game: nothing of it is raised, sent or fought. Existing scenarios keep everything on.",
              "The scenario editor's War tab is now under Wars in the Features tab.",
            ],
          },
        ],
        button: "To the airfield",
      },
    ],
  },
  {
    // "battlefield ground drawn the way the ownership hand-over animation is, plus a moving front border"
    // (the owner, 2026-11-01): the battlefield draws its sides' regions itself, with the border where the
    // holders meet (Map/frontGroundLayer.js).
    id: "2026-11-moving-fronts",
    kind: "minor",
    date: "2026-11-01",
    channel: "beta",
    banners: [
      {
        title: "Fronts that move",
        items: [
          "Ground taken on a battlefield now looks just like the land of the country that holds it, on every basemap.",
          "The border moves with the fighting: it is drawn where the ground changes hands, not along the old border.",
          "Battlefields are quicker to draw, so the map stays smooth while a turn plays.",
        ],
      },
    ],
  },
  {
    // Distances follow the map's projection; the Workshop's scale line; the Flat Earth projection (2026-11-01).
    id: "2026-11-map-distances",
    kind: "minor",
    date: "2026-11-01",
    channel: "beta",
    banners: [
      {
        title: "Distances that follow the map",
        items: [
          "Troops, fleets, transports and aircraft measure their distances by the map's projection, so every map is as far across as the world it shows.",
          "On a freeform map every distance is a straight line, at the same scale everywhere.",
          "In the Workshop's Projection panel, draw a scale line and say how long it is: the whole map and its scenario are measured by it.",
          "A new Flat Earth projection shows the world as a round map with the North Pole at its centre.",
        ],
      },
    ],
  },
  {
    // A suggestion's border changes are groups of neighbouring regions; now it says how many regions (2026-11-01).
    id: "2026-11-suggestion-regions",
    kind: "minor",
    date: "2026-11-01",
    channel: "beta",
    banners: [
      {
        title: "Suggestions count their regions",
        items: [
          "When you suggest changes to a community scenario, the Borders line now says how many regions you merged into others, reshaped or added.",
          "Each border change is a group of neighbouring regions that is accepted or rejected together, so many merges can be a few changes.",
        ],
      },
    ],
  },
  {
    // The desktop app packs only what it runs (2026-11-01).
    id: "2026-11-lighter-desktop",
    kind: "minor",
    date: "2026-11-01",
    channel: "beta",
    banners: [
      {
        title: "A lighter desktop app",
        items: [
          "The desktop app is a smaller download: about 40 MB less on Windows.",
          "It takes up about 100 MB less space once installed.",
          "Updates have far fewer files to put in place, so they finish sooner.",
        ],
      },
    ],
  },
  {
    // PR #916 (DupliM2001), rebuilt on beta: the Politics tab, goal progress, picture basemaps, deals and annexations kept (2026-10-31).
    id: "2026-10-politics-and-goals",
    kind: "minor",
    date: "2026-10-31",
    channel: "beta",
    banners: [
      {
        title: "Parties, goals and promises kept",
        items: [
          "A Politics tab beside Diplomacy and Economy shows a country's government and its main parties, with their ideologies, leaders, seats and support. Ask for it once; the story moves it from then on.",
          "Under your standing goal, Assess progress says how far it has come: what is done, what stands in the way and what to do next.",
          "A deal agreed in a diplomatic chat is now kept as an agreement, and its terms are carried out when they fall due.",
          "An annexation an event tells of now happens on the map, and a country joining a war takes the side against the countries it names.",
          "In the map editor, a picture of a map asks how it is drawn and where it lies, stays sharp when you zoom in, and the mouse wheel zooms a whole level a notch.",
        ],
      },
    ],
  },
  {
    // Group diplomacy: countries added to a conversation, conversations renamed, members tagged (PR #917, 2026-10-31).
    id: "2026-10-group-diplomacy",
    kind: "minor",
    date: "2026-10-31",
    channel: "beta",
    banners: [
      {
        title: "Group diplomacy",
        items: [
          "Add countries to a diplomatic conversation with Add Country in its header.",
          "Rename a conversation with the pencil beside its title.",
          "In a group conversation, tag countries with the @ chips above the message box: only the countries you tag answer.",
        ],
      },
    ],
  },
  {
    // The phone layout: the main menu, the library's cards and the in-game buttons (PR #918, 2026-10-31).
    id: "2026-10-phone-layout",
    kind: "minor",
    date: "2026-10-31",
    channel: "beta",
    banners: [
      {
        title: "A tidier phone layout",
        items: [
          "On a phone, the main menu's tabs and buttons line up evenly, and searching and sorting the library take a row each.",
          "Game cards in the library are more compact on small screens.",
          "In a game on a phone, the menu, date and search buttons match in size, the advisor's button sits clear of the map switch, and the War Room button is smaller.",
        ],
      },
    ],
  },
  {
    // Peace offered through the diplomatic chats, when the AI decides it, with each country's war in its diplomacy (2026-10-30).
    id: "2026-10-peace-in-the-chats",
    kind: "minor",
    date: "2026-10-30",
    channel: "beta",
    banners: [
      {
        title: "Peace at the table",
        items: [
          "An enemy offers peace in its diplomatic chat with you, in its leader's own words, with the terms to accept or decline right there.",
          "Peace is offered only when a country decides to, not at a fixed weariness: a weary country may still fight on, a strong one may still want peace.",
          "Put your own terms with Peace in the chat with an enemy, and its leader answers them in the reply: accepts, declines or offers other terms.",
          "Countries at war know their own war in diplomacy: weariness, supplies, ground, battlefields and allies. One running short may ask you for help.",
        ],
      },
    ],
  },
  {
    id: "2026-10-ai-in-your-language",
    kind: "minor",
    date: "2026-10-29",
    banners: [
      {
        title: "Suggestions in your language",
        items: [
          "The suggested actions in the Actions panel are written in the language you play in again, not in English.",
          "Interactive events, intelligence briefings, country statistics and scripted events follow your language the same way.",
          "When you play in English, a scenario set to another language is still written in that language.",
        ],
      },
    ],
  },
  {
    id: "2026-10-community-dates",
    kind: "minor",
    date: "2026-10-29",
    banners: [
      {
        title: "Find scenarios by date",
        items: [
          "The Community tab's start and end date filters now find scenarios by the date they begin. Before, any date range showed nothing.",
          "Set only a start or only an end to see everything after or before it; scenarios set before the common era count too.",
        ],
      },
    ],
  },
  {
    id: "2026-10-discord-invites",
    kind: "minor",
    date: "2026-10-29",
    banners: [
      {
        title: "Invite friends from Discord",
        items: [
          "In a shared game, your Discord status shows the game as joinable: invite a friend from Discord and they get a popup in their game asking them to join.",
          "When someone asks to join your shared game from your Discord profile, you get a popup to accept or decline.",
          "In the desktop app, with Show what I am playing on Discord switched on.",
        ],
      },
    ],
  },
  {
    id: "2026-10-renamed-regions",
    kind: "minor",
    date: "2026-10-28",
    channel: "beta",
    banners: [
      {
        title: "Renamed regions and a tidier top bar",
        items: [
          "A region renamed by an event shows its new name on its place card and in each country's list of territory, for every player in a shared game.",
          "On a computer, the menu button at the top left is now the same height as the game's name and the Exit Game button beside it.",
        ],
      },
    ],
  },
  {
    id: "2026-10-fixes-from-reports",
    kind: "minor",
    date: "2026-10-28",
    banners: [
      {
        title: "Fixes from your reports",
        items: [
          "When an event says an army took a region, the region changes hands on that date if enough of that army's troops are nearby (more for a larger region): its nearest troops move in, and the other side's troops there fall back.",
          "Countries no longer run out of men after a front or two: drafts, reinforcements and the troops a deployment calls up come in again.",
          "When an event or your action makes a country another's puppet, vassal or protectorate, it now becomes one, and freeing, annexing or a revolt is recorded too.",
          "A time skip no longer makes a second copy of a unit already on the map; copies already in a save are removed, and deleting one removes only that one.",
          "On a map you drew yourself, real-world countries no longer creep into the country list. On phones, the Diplomacy panel's institutions fit the screen and the War Room button no longer covers the Actions panel.",
          "Scripted events are written in your language, and Antarctica's snow is no longer cut into by triangles when zoomed out.",
          "A time skip on a map with many countries finishes sooner: working out each country's statistics no longer rereads the whole map for every name.",
        ],
      },
    ],
  },
  {
    // What a real-key test of the game found (2026-10-28).
    id: "2026-10-ai-mended",
    kind: "minor",
    date: "2026-10-28",
    channel: "beta",
    banners: [
      {
        title: "The AI, mended",
        items: [
          "The Game Master can start wars again: a unit's orders put in other words, or an answer sent back in an odd format, no longer spoil the preview.",
          "A battlefield the AI named with a code is called by its sides instead, such as \"France - Italy front\", in new games and saved ones.",
          "A war's name no longer carries part of its cause after it.",
          "The AI console now shows how many tokens each of your advisor's answers used.",
          "Your advisor no longer measures a country's military strength by how many regions it holds.",
        ],
      },
    ],
  },
  {
    id: "2026-10-spies-with-reason",
    kind: "minor",
    date: "2026-10-28",
    banners: [
      {
        title: "Spies with a reason",
        items: [
          "Foreign agents in your country now come from those with a reason to send them: your enemies and rivals, and powers with a real stake in your affairs.",
          "A country with no interest in you, or no spy service to speak of, no longer plants agents in your country.",
        ],
      },
    ],
  },
  {
    // The time skip was never shown the regions nobody rules, so an order to take the wild land next door could not
    // be carried out; and a week's reason for a change to a country replaced that country's whole description
    // (Discord spike, 2026-10-28). Then (2026-10-29): wild land one sea away counts as within reach by ship, a
    // patrol keeps to its own ground (a fleet was drifting onto the coast), and in a shared game a player's letter
    // carries the game date, a letter to an AI government waits while a week is played, and each player has an
    // advisor of their own government who brings them its secrets.
    id: "2026-10-unruled-land",
    kind: "minor",
    date: "2026-10-29",
    banners: [
      {
        title: "Wild land and a confidant",
        items: [
          "On maps with land no country rules, the story now knows which of it lies beside each country, or across a strait or a bay from its coast, so an order to settle or take it can be carried out.",
          "A country's description from the scenario now stays as written when the story changes something about it, instead of being replaced by a one-line note.",
          "Fleets on patrol now stay at sea, and armies on patrol stay on land, instead of drifting onto the coast or into the water.",
          "In shared games, each player has an advisor from their own government, who brings them in Diplomacy what it learns in secret.",
          "In shared games, letters between players now show the game date.",
          "In shared games, letters to countries the AI plays, and new goals, can't be sent while a week is being played: send them once its news is in. Letters between players still go through.",
        ],
      },
    ],
  },
  {
    id: "2026-10-zoom-keys",
    kind: "minor",
    date: "2026-10-27",
    banners: [
      {
        title: "Zoom in and out",
        items: [
          "On a computer, Ctrl and = (or +) now makes everything larger again, as Ctrl and - makes it smaller.",
          "Ctrl and 0 puts the size back to normal. On a Mac, use Cmd.",
        ],
      },
    ],
  },
  {
    // "make it so you can do all the map controls with 2 fingers on a trackpad, and make it so mouse you can just
    // right click to do them"; "make it so on track pad, a one finger click and drag pans but 2 finger drag turns
    // tilts and rotates" (the owner, 2026-10-27).
    id: "2026-10-turn-and-tilt",
    kind: "minor",
    date: "2026-10-27",
    channel: "beta",
    banners: [
      {
        title: "Turn and tilt the map",
        items: [
          "Drag with the right mouse button to turn and tilt the map: sideways turns it, up and down tilts it.",
          "On a trackpad, a two-finger drag now turns and tilts the map, both at once, instead of zooming. Pinch to zoom.",
          "A one-finger click and drag still moves the map, and a mouse wheel still zooms.",
          "It works the same in the War Room, and Shift with the arrow keys still turns and tilts the map too.",
        ],
      },
    ],
  },
  {
    id: "2026-10-globe-and-renames",
    kind: "minor",
    date: "2026-10-27",
    banners: [
      {
        title: "A smoother globe",
        items: [
          "Globe rotation and celestial star rendering run smoother with fewer frame drops.",
          "A city renamed in your game shows its new name in its place popup as well as on the map.",
          "A city renamed by an event is renamed on the map more reliably.",
        ],
      },
    ],
  },
  {
    // A shared game's players whose groups founded countries stayed seated on the groups, so the AI played the new
    // countries' armies and wars and their secrets reached no one; every AI letter went to the host's seat; and a
    // capital a country named was never starred on the map; and the time skip's prompt named every player's
    // polity together as if one ("Northreach and Eastwatch is played by a human") (Discord spike, 2026-10-27).
    id: "2026-10-founded-countries",
    kind: "minor",
    date: "2026-10-27",
    banners: [
      {
        title: "Your country, your mail",
        items: [
          "In a shared game, when your people found a country of their own and hand it their land, you now play that new country from then on.",
          "Its armies, its wars and what only its government knows are yours, along with your queued orders and conversations. Before, the AI took the new country over.",
          "The new country's leader, government and goals are written from your story, as for any country the world founds.",
          "In a shared game, each letter a government writes now reaches the player it was written to. Before, every letter went to the host.",
          "A city a country makes its capital now gets the capital's gold star on the map.",
          "In a shared game, the AI now treats each player's country as a country of its own, with its own aims, even when two players are at war. Before, it could read them as one.",
        ],
      },
    ],
  },
  {
    // A few panels showed a game date as stored (0354-02-19), and the time skip's troop orders with a mistyped year
    // (2354 for 0354) were moved to the week's first day (Discord spike, 2026-10-27).
    id: "2026-10-dates-and-orders",
    kind: "minor",
    date: "2026-10-27",
    banners: [
      {
        title: "Dates as you read them",
        items: [
          "Dates in the institutions, projects, unit, place and country panels now read as 19 February 354, as the rest of the game writes them.",
          "A troop order given for a day of the week is now carried out on that day, even when its year came out wrong in the order.",
        ],
      },
    ],
  },
  {
    // The Workshop's selection gained a Fit to background slider: the selected regions' coasts are pulled onto
    // the shore the background picture, reference image or basemap shows (2026-10-27).
    id: "2026-10-fit-to-background",
    kind: "minor",
    date: "2026-10-27",
    banners: [
      {
        title: "Coasts that follow the map",
        items: [
          "In the map editor, select regions and slide Fit to background: their coasts move onto the shoreline your background picture shows.",
          "It works on your own map picture and the reference image you trace, and on the built-in basemaps where your regions already cover the land.",
          "The further you slide, the further a coast may move to find the shore. Slide back to Off to put it back, or undo it like any edit.",
          "Only coasts move: a border between two land regions keeps its line, and only its end slides onto the shore, so neighbours still meet.",
        ],
      },
    ],
  },
  {
    id: "2026-10-peace-and-weariness",
    kind: "minor",
    date: "2026-10-26",
    banners: [
      {
        title: "Peace, weariness and the phone",
        items: [
          "Once a war ends in peace, the War Room button for it goes away straight away.",
          "Calls to arms in a war that has ended lapse, so leaving one unanswered no longer costs you reputation.",
          "Peace terms show your own country's war weariness beside your enemy's, with a word for how weary each is.",
          "Listening in on a region now opens on its country's feed first.",
        ],
      },
    ],
  },
  {
    // Claude Opus 5.5 and Sonnet 5.5 refused forced tool choice and temperature (test sessions, 2026-10-26).
    id: "2026-10-newer-claude",
    kind: "minor",
    date: "2026-10-26",
    banners: [
      {
        title: "Newer Claude models",
        items: [
          "Claude Opus 5.5 and Sonnet 5.5 now answer every task: time skips and country sheets no longer fail when they turn down settings older models took.",
        ],
      },
    ],
  },
  {
    // Every time skip event was shown to every player of a shared game, so a covert order's outcome reached its
    // targets and rivals (Discord spike, 2026-10-26).
    id: "2026-10-shared-secrets",
    kind: "minor",
    date: "2026-10-26",
    banners: [
      {
        title: "Secrets stay secret in shared games",
        items: [
          "When several people play, what your government does in secret is now told to you alone: the other players no longer read the outcome of your covert orders.",
          "Anyone in on the secret, or who uncovers it, is told too.",
          "What others could see happen, such as ships sailing or a minister dismissed, can still reach them as news of its own.",
        ],
      },
    ],
  },
  {
    // A scenario whose oceans are regions of their own put a new fleet past the map's bottom edge: the placer took
    // the sea for "where no region is" (Discord spike, fantasy scenario, 2026-10-26).
    id: "2026-10-fleets-at-sea",
    kind: "minor",
    date: "2026-10-26",
    banners: [
      {
        title: "Fleets set sail on the right water",
        items: [
          "On maps where the seas are drawn as regions of their own, a new or moved fleet could be put past the edge of the map, where no one could see it.",
          "Fleets now go to the water off their coast, inside the map, and sea regions count as sea when the game places ships and armies.",
        ],
      },
    ],
  },
  {
    // A player at war with Ireland had no War Room: the war was kept as Britain and Ireland against "1" and "2"
    // (battle-of-europe-session-2, 2026-10-25).
    id: "2026-10-war-sides",
    kind: "minor",
    date: "2026-10-25",
    banners: [
      {
        title: "Wars have the right sides",
        items: [
          "A war you declared could be recorded with you and your enemy on the same side, so no front opened and the War Room button never appeared.",
          "Such a war is now read the right way round when your game opens: its front opens on the next time skip, and with it the War Room.",
          "New wars can no longer be recorded that way.",
        ],
      },
    ],
  },
  {
    // "get rid of the idle troop animation that makes it look like they are at war or battling" (the owner, 2026-10-25).
    id: "2026-10-still-fronts",
    kind: "minor",
    date: "2026-10-25",
    banners: [
      {
        title: "Quiet fronts stay quiet",
        items: [
          "Between time skips, troops on a front no longer push forward and fall back, and the ground along it no longer flickers between the two sides' colours.",
          "A front now stands still until the next time skip, when what really happened is played out on the map as before.",
          "Nothing about the fighting itself has changed.",
        ],
      },
    ],
  },
  {
    // "the ai is mistaking itself as being the player country talking to the united states (its talking to washington
    // but it is playing the united states)" (the owner, 2026-10-25).
    id: "2026-10-own-voice",
    kind: "minor",
    date: "2026-10-25",
    banners: [
      {
        title: "Countries speak for themselves",
        items: [
          "Countries that write to you, or answer you in a conversation, are now told plainly which country they are and that you are the one they are writing to.",
          "A message shown as another country's should no longer read as your side of the exchange, such as the United States telling Washington to back off.",
          "This covers replies in your conversations, notes sent after events, and notes sent between turns.",
        ],
      },
    ],
  },
  {
    id: "2026-10-interactive-offers",
    kind: "minor",
    date: "2026-10-25",
    banners: [
      {
        title: "Interactive events, less often",
        items: [
          "A time skip now offers an interactive event about one skip in five: one in four when it has an event worth playing out, and never on the skip right after the last offer.",
          "A scene you play out no longer shortens the wait for the next offer.",
          "Campaigns that start on the same date no longer get their offers on the same skips.",
        ],
      },
    ],
  },
  {
    id: "2026-10-faster-updates",
    kind: "minor",
    date: "2026-10-25",
    banners: [
      {
        title: "Faster updates",
        items: [
          "An update found as the game opens no longer spends minutes going through every file you already have: it checks them against the list the last update left, in a second or two.",
          "Only what changed is downloaded, as before, and the game restarts on the new version.",
          "The first update after installing the game from its installer still goes through every file once.",
        ],
      },
    ],
  },
  {
    id: "2026-10-espionage-part-2",
    kind: "major",
    date: "2026-10-24",
    banners: [
      {
        theme: "espionage2",
        scene: "orders",
        title: "Espionage, Part 2",
        subtitle: "Orders in the dark",
        lead: "Your agents now take orders. Send them after a country's army or its science, or have them sabotage, recruit and assassinate: the world feels what they do, and unless one is caught and made to talk, never learns it was you.",
        sections: [
          {
            heading: "Orders",
            icon: "chess",
            items: [
              "Tell each network what to collect on: diplomacy, the military, research and technology, economic policy or internal politics.",
              "Order an operation: sabotage, recruit a source, assassinate, or anything else you can put in words.",
              "Each order shows its odds of success and its risk of capture before you give it.",
            ],
          },
          {
            heading: "In the world",
            icon: "eye",
            items: [
              "An operation is carried out during the next time skip, and the world reacts to what it did.",
              "An operation that is never traced is never tied to you: the world only sees what happened.",
              "A recruited source makes its network harder to catch, and its reports draw on what the source knows.",
              "How much of an intercept you can read now rests on your own service: a world-class one reads nearly every word, a weak one only scraps.",
            ],
          },
        ],
      },
      {
        theme: "espionage2",
        scene: "custody",
        title: "Not Every Agent Talks",
        subtitle: "Caught is not the same as identified",
        lead: "A captured agent is not always made to say who sent them. One who never talks dies under interrogation, and the trail ends there.",
        sections: [
          {
            heading: "Your agents",
            icon: "people",
            items: [
              "An agent of yours who is caught may die in custody without giving you away, and the country that caught them never learns who sent them.",
              "The Operations log in the Intelligence tab keeps what every operation came to.",
            ],
          },
          {
            heading: "Theirs",
            icon: "wall",
            items: [
              "A foreign agent your service catches is not always identified either: when they die under interrogation, there is no one to expel or turn.",
              "When your service does learn who sent them, you decide as before: expel them, or turn them.",
            ],
          },
        ],
        button: "To the field",
      },
    ],
  },
  {
    // "the deployment tool in the war room doesnt seem to work. it does draw the line, but the troops are never actually
    // deployed" (the owner, 2026-10-24).
    id: "2026-10-deploy-calls-up",
    kind: "minor",
    date: "2026-10-24",
    banners: [
      {
        title: "The Deploy tool deploys troops",
        items: [
          "In the War Room, drawing a deployment line or placing a swarm now calls up fresh troops there. They come in when time next passes.",
          "Choose how many formations to call up as you draw it. Leave it empty for as many as a usual draft, or put 0 to only move where new troops arrive.",
          "It works where your army is already large: only the men your country has left and the room along the front limit it.",
          "The deployment's card says how many are coming, how many came, or why none could be called up, such as no men left to serve.",
          "Levies, drafts and reinforcements still come in on the line or at the swarm's place afterwards.",
        ],
      },
    ],
  },
  {
    // "there is a report that on the android version during a time skip it just completely freezes permenantly and
    // you cant click any buttons or do anything" (the owner, 2026-10-23).
    id: "2026-10-skip-freeze",
    kind: "minor",
    date: "2026-10-24",
    banners: [
      {
        title: "Time skips no longer freeze",
        items: [
          "A time skip no longer freezes the game on phones in scenarios with many countries, vassals and treaties, such as 1836: The Victorian Era.",
          "Time skips are faster everywhere: the game works out who is who in the world's treaties and vassals once per check, and copies each country's politics far less often.",
          "Nothing in your games changes: the same countries, treaties and vassals, worked out faster.",
          "On a computer, an update found as the game opens no longer leaves its screen not responding.",
        ],
      },
    ],
  },
  {
    id: "2026-10-games-and-groups",
    kind: "minor",
    date: "2026-10-17",
    banners: [
      {
        title: "Games, groups and the map editor",
        items: [
          "Archiving or deleting the game you have open takes you back to the menu, an archived game can be deleted from its card, emptying Recently deleted works everywhere, and a diplomacy message's copy button stays while you reach for it. In the Actions tab, the suggested actions and your own open one at a time. Your own Agent can be OpenCode as well.",
          "Create a faction is now part of Play as a group, and choosing a group's area shows the country picker's map.",
          "The map follows the story: a country that replaces another takes its land, an annexation you order reaches the map when the turn tells it, a war under an armistice can still be settled, and a war fought overseas opens a battlefield where your troops stand on the enemy's land.",
          "The map editor is laid out anew in the menus' style, with its sidebar on the right or the left, quicker tools, smooth zooming even on very detailed maps, pasted regions kept to the map's own detail, a Simplify button, and fewer notes in the way.",
          "The Community tab can show only the scenarios that begin between two dates, and publishing says when a scenario's file is too large for GitHub.",
          "Modern Day is played on the real world's provinces again, and campaigns begun on the hand-drawn map keep it as Modern Day (classic map); the Northern Forests climate zone is redrawn.",
        ],
      },
    ],
  },
  {
    id: "2026-10-country-picker-cards",
    kind: "minor",
    date: "2026-10-17",
    banners: [
      {
        title: "A bigger country picker",
        items: [
          "Choosing a country opens a larger picker: the map beside a list of the countries you can play.",
          "Each country in the list shows its flag where one is known, and its colour on the map.",
          "The map and the list use the scenario's own country colours.",
          "Scenario cards show their cover whole, with the name and description below it.",
          "Community cards line up, with their counts and buttons on one line at the bottom.",
        ],
      },
    ],
  },
  {
    // "make it so you can also deploy "armies" which are just groups of troops not arranged in a front", "a group
    // should also be run by a single general. using the deploy tool should give the option to do a front or swarm",
    // "troops should move independantly like they do in fronts", "JUST MAKE IT DEPLOY IN A GROUPED FORMATION TO
    // START. what happens after they are deployed is UP TO THE ENGINE AND THE PLAYERS ORDERS" (the owner, 2026-10-16).
    id: "2026-10-swarms",
    kind: "major",
    date: "2026-10-16",
    banners: [
      {
        theme: "swarms",
        title: "Swarms",
        subtitle: "Armies before there were fronts",
        lead: "Fronts have not always existed. Troops can now be deployed as a swarm: grouped together at one place under a general of their own, instead of strung along the border.",
        sections: [
          {
            heading: "A front or a swarm",
            icon: "flag",
            items: [
              "In the War Room the Deploy tool asks which: draw a line for a front, or click a place for a swarm.",
              "Your levies, drafts and reinforcements come in there grouped together, and join the swarm while it is near; once it has marched on, the next ones come in as a new swarm.",
            ],
          },
          {
            heading: "One general",
            icon: "people",
            items: [
              "Every swarm comes under a general of its own, who commands it as any general does: talk to him, light up his troops or pick them out.",
            ],
          },
          {
            heading: "Fought like any troops",
            icon: "swords",
            items: [
              "Once deployed, a swarm's troops are troops like any other: they move and fight one by one, as your orders and the battle decide.",
            ],
          },
          {
            heading: "Through the ages",
            icon: "book",
            items: [
              "In games set before 1900 a war's troops come as swarms; from 1900 on, along fronts.",
              "Scenario designers choose how their scenario's wars are fought, and how each side of a front it begins with is deployed.",
            ],
          },
          {
            heading: "The vault door",
            icon: "gear",
            items: [
              "The vault door now always opens the first game after an update. Its one setting, Every time the game opens, shows it at every start.",
              "The Economy tab opens again for every country: it no longer stops on a stat sheet error.",
            ],
          },
          {
            heading: "Military power",
            icon: "chess",
            items: [
              "Your military figures now change with what you do: training, new weapons, a bigger defence budget and a larger army raise them over the years, and losses and cuts lower them.",
            ],
          },
        ],
        button: "To the field",
      },
    ],
  },
  {
    // Beta's PR #884 (Briekdr), and alpha's last two, brought into the lab on 2026-10-15. A minor update
    // ("diplomatic map should be marked a minor update", the owner).
    id: "2026-10-diplomatic-map",
    kind: "minor",
    date: "2026-10-16",
    banners: [
      {
        title: "The Diplomatic Map",
        items: [
          "Switch the map between Political and Diplomatic at the bottom right, under the advisor's button, or in Settings, Map: every country, and the ground taken on a battlefield, takes the colour of where it stands with you.",
          "A legend beside the switch says what each colour means.",
          "Each time the game opens, the map starts on Political.",
          "Settings has a Sound page for the music, its volume and the sound effects.",
          "Dragging the map glides more smoothly, and the map no longer stays stuck on loading when a tile server stalls.",
          "Your AI key can be shown or hidden as you type it.",
          "In a shared game, a guest's institution business no longer takes the host's own threads with it.",
        ],
      },
    ],
  },
  {
    id: "2026-10-wars-and-fronts-2",
    kind: "major",
    date: "2026-10-16",
    banners: [
      {
        theme: "warsAndFronts2",
        scene: "front",
        title: "Wars and Fronts",
        subtitle: "Part Two",
        lead: "Wars are fought by troops who tire, dig in and run short, under skies that turn, against a commander who thinks days ahead.",
        sections: [
          {
            heading: "Troops of flesh and steel",
            icon: "swords",
            items: [
              "Troops tire as they march and fight, and recover at rest.",
              "Armies muster over weeks, along a curve the scenario sets.",
              "Each country fights with its own quality, technology, arms and mix of units.",
              "Every country is rated against every other: how well it fights, its army, navy and air force, what its forces have to spend, and its people. Its strength comes from these, never from how much land it holds.",
              "Scenario designers rate every country at once, twenty to a request, and the ratings ship with the scenario. A country left out is rated when the game first needs it.",
              "Ground on a battlefield changes hands only where troops take it.",
            ],
          },
          {
            heading: "Walls and supplies",
            icon: "wall",
            items: [
              "Fortified lines must be broken through, and take time to build.",
              "War resources pay for fortifications, and your economy refills them.",
              "Harsh winters wear down every army caught out in them.",
            ],
          },
          {
            heading: "In the air and at sea",
            icon: "plane",
            items: [
              "Every country at war flies its air arm over its battlefields, to support its troops, strike the enemy's, or stay grounded.",
              "You can see each side's aircraft circling over the battlefields.",
              "Command your fleets: patrol, blockade, escort or seek battle.",
            ],
          },
          {
            heading: "The War Room",
            icon: "flag",
            items: [
              "Fortify: draw a line to be built and choose how strong.",
              "Deploy: draw where your reinforcements come in.",
              "Fleets: give your ships their stations and orders.",
              "Supply: see which of your ground is stretched or cut off, and which of theirs is cut off.",
              "Rehearse the next week: see where the front would be with your orders as they stand.",
              "Weather ahead: the next two weeks of weather, to time an offensive by.",
            ],
          },
        ],
      },
      {
        theme: "warsAndFronts2",
        scene: "commander",
        title: "A Commander Worth Fearing",
        subtitle: "It thinks days ahead",
        lead: "The countries you fight no longer follow a script. They plan.",
        sections: [
          {
            heading: "It looks ahead",
            icon: "chess",
            items: [
              "Like a chess engine, it rehearses a dozen plans days ahead on a copy of the battle and chooses the best.",
              "It weighs ground, towns, capitals, its strength, its supply, and troops nearly cut off.",
            ],
          },
          {
            heading: "Trained to win",
            icon: "star",
            items: [
              "Trained in thousands of fair duels on random battlefields, it beats every simple habit, from always attacking to always digging in.",
              "A deep thrust into its land is answered with a counter-offensive.",
              "It thinks away from the page, so the map stays smooth while it does, and on a computer it thinks the next turn through while you read.",
              "On a computer with several cores it weighs its plans on all of them at once, so war turns go faster.",
            ],
          },
          {
            heading: "Scripted wars",
            icon: "flag",
            items: [
              "Scenario designers can script a war to be lost: that side is led by a plainer commander, and good play can still turn it.",
              "The difficulty sets who you face: a plainer commander on the easy levels, one that weighs how you are likely to answer on the hard ones.",
            ],
          },
          {
            heading: "Know your enemy",
            icon: "eye",
            items: [
              "An agent in one of their countries finds out what their staff plans, and your aircraft see where it sends its troops.",
              "When a war ends, an after-action report tells its turning points, and stays to be read again.",
            ],
          },
        ],
        button: "To the front",
      },
    ],
  },
  {
    // An update of its own, with its own look: "have the weather update have its own custom major update post rather
    // than being on the main wars and fronts post" (the owner, 2026-10-16).
    id: "2026-10-seasons-and-weather",
    kind: "major",
    date: "2026-10-16",
    banners: [
      {
        theme: "seasonsAndWeather",
        title: "Seasons and Weather",
        subtitle: "The ground fights back",
        lead: "The world has climates now. Every front lives through its seasons, and the weather decides as much as the generals do.",
        sections: [
          {
            heading: "Climate zones",
            icon: "map",
            items: [
              "Seasons and weather follow climate zones drawn across the world: the real world's on the built-in maps, or a scenario's own.",
              "Clear skies are the commonest weather of all.",
            ],
          },
          {
            heading: "Weather that fights",
            icon: "rain",
            items: [
              "Rain, storms, mud, snow, blizzards, frost, heat and fog slow armies, blunt attacks and wear troops down.",
              "The weather is drawn on the map in each zone's own shape, at every zoom; Settings has a switch for it.",
              "Your advisor knows the season and the weather.",
            ],
          },
          {
            heading: "Ice and ground",
            icon: "snow",
            items: [
              "Lakes and seas can freeze hard enough to cross, and thaw under those still on them.",
              "Rough ground slows an advance.",
            ],
          },
        ],
        button: "Into the weather",
      },
    ],
  },
  {
    // Released before there was a notice to tell of it: "even though its already been released, make a banner for
    // the music update with large floating musical notes that are interactive and music themed" (the owner).
    id: "2026-10-music",
    kind: "major",
    date: "2026-10-13",
    banners: [
      {
        theme: "music",
        title: "The Music",
        subtitle: "A score for every campaign",
        lead: "Open Historia has a soundtrack now, music by Scott Buckley that follows you from the menu to the battlefield.",
        sections: [
          {
            heading: "From the menu to the front",
            icon: "note",
            items: [
              "The menu plays Passage Of Time and Clear Skies, taking turns each visit.",
              "Opening a game swells into the piece's own dramatic build, timed to land as the map appears.",
              "The War Room and the battlefields play Legionnaire and Vanguard.",
            ],
          },
          {
            heading: "Music for scenarios",
            icon: "book",
            items: [
              "Scenario designers choose tracks for loading, for play, for war and for battle from the community hub's music.",
              "A track you already have is never downloaded twice.",
            ],
          },
          {
            heading: "Yours to control",
            icon: "gear",
            items: [
              "Settings show what is playing and who made it.",
              "Sound effects, the vault door's among them, can be turned off.",
            ],
          },
        ],
        button: "Play on",
      },
    ],
  },
];

// Newest first (an update of the same day keeps its place).
const newestFirst = (list) => Object.freeze(list
  .map((update, index) => ({ update, index }))
  .sort((a, b) => (a.update.date < b.update.date ? 1 : a.update.date > b.update.date ? -1 : a.index - b.index))
  .map(({ update }) => update));
// Every update, for the history.
export const UPDATES = newestFirst([...RELEASES, ...NEW_UPDATES, ...PAST_UPDATES]);
// The updates a device may be shown behind the door: those written as notices, never the history from before
// notices existed (notesPast.js). "make sure people ONLY see the update popup things for the updates that are
// actually being added (plus the music one), not for every update in the history" (the owner, 2026-10-16).
export const NOTICE_UPDATES = newestFirst([...RELEASES, ...NEW_UPDATES]);
