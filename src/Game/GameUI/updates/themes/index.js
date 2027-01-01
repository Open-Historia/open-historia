/*! Open Historia — the major updates' own banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Each major update's banners may have a look of their own (notes.js says how
// one is added). A theme is named here with two things:
//
//   Page     its banners, given { banner, update }: loaded only when one of
//            them is shown (the notice draws the way between pages)
//   chrome   how that way between them is dressed (UpdateNotice.jsx reads it
//            at once): { button, arrow, dot: { on, off, radius }, skip }, each
//            a style laid over the plain one; or (banner) => that, for a theme
//            that dresses each banner in its own palette (chronicleChrome.js). "everything to do with it should
//            be themed" (the owner, 2026-10-15): nothing of a theme's notice is
//            the game's own blue.
//
// A banner naming a theme that is not here is shown in the decorated default
// (UpdateNotice.jsx DefaultBanner), its way between pages in its palette.

import { lazy } from "react";

import { RESOURCES_CHROME } from "./resourcesChrome.js";
import { SHOP_CHROME } from "./machineShopChrome.js";
import { FREIGHT_CHROME } from "./freightChrome.js";
import { CONFERENCE_CHROME } from "./conferenceChrome.js";
import { ARMISTICE_CHROME } from "./armisticeChrome.js";
import { REGION_CHROME } from "./industrialRegionsChrome.js";
import { FACTORIES_CHROME } from "./factoriesChrome.js";
import { WORKFORCE_CHROME } from "./workforceChrome.js";
import { RELIEF_CHROME } from "./reliefChrome.js";
import { RESERVES_CHROME } from "./reservesChrome.js";
import { PATROLS_CHROME } from "./patrolsChrome.js";
import { ACCOUNTS_CHROME } from "./accountsChrome.js";
import { ACHIEVEMENTS_CHROME } from "./achievementsChrome.js";
import { AI_OVERHAUL_CHROME } from "./aiOverhaulChrome.js";
import { AIR_RAID_CHROME } from "./airRaidChrome.js";
import { BACK_CHANNELS_CHROME } from "./backChannelsChrome.js";
import { CHRONICLE_CHROME } from "./chronicleChrome.js";
import { CODING_AGENTS_CHROME } from "./codingAgentsChrome.js";
import { COMMAND_MAP_CHROME } from "./commandMapChrome.js";
import { CABINET_CHROME } from "./cabinetChrome.js";
import { ASSEMBLY_CHROME } from "./assemblyChrome.js";
import { EXCHANGE_CHROME } from "./exchangeChrome.js";
import { INDUSTRY_CHROME } from "./industryChrome.js";
import { CONTINUOUS_TIME_CHROME } from "./continuousTimeChrome.js";
import { DIPLOMATIC_ATLAS_CHROME } from "./diplomaticAtlasChrome.js";
import { ESPIONAGE_2_CHROME } from "./espionage2Chrome.js";
import { FLAG_CREATOR_CHROME } from "./flagCreatorChrome.js";
import { MODDING_CHROME } from "./moddingChrome.js";
import { MUSIC_CHROME } from "./musicChrome.js";
import { MAP_EDITOR_V2_CHROME } from "./mapEditorV2Chrome.js";
import { CAMPAIGN_RECORDS_CHROME } from "./campaignRecordsChrome.js";
import { PROJECTS_CHROME } from "./projectsChrome.js";
import { ROSTRA_CHROME } from "./rostraChrome.js";
import { SEASONS_CHROME } from "./seasonsChrome.js";
import { SEA_AND_AIR_CHROME } from "./seaAndAirChrome.js";
import { SHARED_WORLDS_CHROME } from "./sharedWorldsChrome.js";
import { SWARMS_CHROME } from "./swarmsChrome.js";
import { THEMES_CHROME } from "./themesChrome.js";
import { WARS_AND_FRONTS_2_CHROME } from "./warsAndFronts2Chrome.js";

export const THEMES = Object.freeze({
  resources: { Page: lazy(() => import("./Resources.jsx")), chrome: RESOURCES_CHROME },
  machineShop: { Page: lazy(() => import("./MachineShop.jsx")), chrome: SHOP_CHROME },
  freight: { Page: lazy(() => import("./Freight.jsx")), chrome: FREIGHT_CHROME },
  conference: { Page: lazy(() => import("./Conference.jsx")), chrome: CONFERENCE_CHROME },
  armistice: { Page: lazy(() => import("./Armistice.jsx")), chrome: ARMISTICE_CHROME },
  industrialRegions: { Page: lazy(() => import("./IndustrialRegions.jsx")), chrome: REGION_CHROME },
  factories: { Page: lazy(() => import("./Factories.jsx")), chrome: FACTORIES_CHROME },
  workforce: { Page: lazy(() => import("./Workforce.jsx")), chrome: WORKFORCE_CHROME },
  relief: { Page: lazy(() => import("./Relief.jsx")), chrome: RELIEF_CHROME },
  reserves: { Page: lazy(() => import("./Reserves.jsx")), chrome: RESERVES_CHROME },
  patrols: { Page: lazy(() => import("./Patrols.jsx")), chrome: PATROLS_CHROME },
  cabinet: { Page: lazy(() => import("./Cabinet.jsx")), chrome: CABINET_CHROME },
  assembly: { Page: lazy(() => import("./Assembly.jsx")), chrome: ASSEMBLY_CHROME },
  exchange: { Page: lazy(() => import("./Exchange.jsx")), chrome: EXCHANGE_CHROME },
  industry: { Page: lazy(() => import("./Industry.jsx")), chrome: INDUSTRY_CHROME },
  continuousTime: { Page: lazy(() => import("./ContinuousTime.jsx")), chrome: CONTINUOUS_TIME_CHROME },
  seaAndAir: { Page: lazy(() => import("./SeaAndAir.jsx")), chrome: SEA_AND_AIR_CHROME },
  commandMap: { Page: lazy(() => import("./CommandMap.jsx")), chrome: COMMAND_MAP_CHROME },
  modding: { Page: lazy(() => import("./Modding.jsx")), chrome: MODDING_CHROME },
  flagCreator: { Page: lazy(() => import("./FlagCreator.jsx")), chrome: FLAG_CREATOR_CHROME },
  accounts: { Page: lazy(() => import("./Accounts.jsx")), chrome: ACCOUNTS_CHROME },
  achievements: { Page: lazy(() => import("./Achievements.jsx")), chrome: ACHIEVEMENTS_CHROME },
  codingAgents: { Page: lazy(() => import("./CodingAgents.jsx")), chrome: CODING_AGENTS_CHROME },
  mapEditorV2: { Page: lazy(() => import("./MapEditorV2.jsx")), chrome: MAP_EDITOR_V2_CHROME },
  campaignRecords: { Page: lazy(() => import("./CampaignRecords.jsx")), chrome: CAMPAIGN_RECORDS_CHROME },
  backChannels: { Page: lazy(() => import("./BackChannels.jsx")), chrome: BACK_CHANNELS_CHROME },
  sharedWorlds: { Page: lazy(() => import("./SharedWorlds.jsx")), chrome: SHARED_WORLDS_CHROME },
  diplomaticAtlas: { Page: lazy(() => import("./DiplomaticAtlas.jsx")), chrome: DIPLOMATIC_ATLAS_CHROME },
  projects: { Page: lazy(() => import("./Projects.jsx")), chrome: PROJECTS_CHROME },
  aiOverhaul: { Page: lazy(() => import("./AiOverhaul.jsx")), chrome: AI_OVERHAUL_CHROME },
  themes: { Page: lazy(() => import("./Themes.jsx")), chrome: THEMES_CHROME },
  rostra: { Page: lazy(() => import("./Rostra.jsx")), chrome: ROSTRA_CHROME },
  airRaid: { Page: lazy(() => import("./AirRaid.jsx")), chrome: AIR_RAID_CHROME },
  espionage2: { Page: lazy(() => import("./Espionage2.jsx")), chrome: ESPIONAGE_2_CHROME },
  swarms: { Page: lazy(() => import("./Swarms.jsx")), chrome: SWARMS_CHROME },
  warsAndFronts2: { Page: lazy(() => import("./WarsAndFronts2.jsx")), chrome: WARS_AND_FRONTS_2_CHROME },
  seasonsAndWeather: { Page: lazy(() => import("./SeasonsAndWeather.jsx")), chrome: SEASONS_CHROME },
  music: { Page: lazy(() => import("./Music.jsx")), chrome: MUSIC_CHROME },
  chronicle: { Page: lazy(() => import("./Chronicle.jsx")), chrome: CHRONICLE_CHROME },
});
