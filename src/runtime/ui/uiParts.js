/*! Open Historia — the game's own buttons, as parts a mod may treat as sprites © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Mods treat the main in-game buttons like sprites that can be moved around,
// edited and programmed ... and they should be replaceable with other sprites
// ... by default they should have the code to do their normal functions"
// (the owner, 2026-12-04).
//
// Each such button carries `data-oh-part="<id>"` where the game draws it
// (Game/GameUI: chat.jsx, actions.jsx, social.jsx, time.jsx, ...). This file
// lists them (UI_PARTS: the id, the name a mod's author sees, and where it
// sits on the editor's 1280 by 720 board), and is the page's side of them:
//
//   rect(id)        where the game has put the part now, in the sprites'
//                   measure (0 0 the middle of the screen, y up), and how far
//                   its own content is scrolled (scrollX, scrollY, in pixels);
//   press(id)       the part does its normal job (its own click);
//   applyParts()    what the mods' sprites say of the parts: moved, hidden,
//                   sized, turned, see-through, re-dressed. Written as one
//                   style sheet over the game's own, so nothing of the game's
//                   layout is rebuilt, and with no mod it is empty;
//   watchPartClicks()  a click on a part a mod has given scripts goes to the
//                   mod's script instead of the button; the script's
//                   doNormalJob then presses it for real.
//   guardReservedParts()  the player's way out (RESERVED_PART_IDS: the game
//                   menu and the leave-the-game button) is never covered;
//                   no mod changes, reprograms or presses it.
//
// A game with no mod that names a part never reaches any of this: every
// button works exactly as it did.

// Where each part sits on the editor's board (left, top, width, height on
// 1280 by 720), as the desktop game lays them out. The page notes the real
// places while a game is open (rememberLayout), and the editor shows those
// once it has them.
import { onScreen, rememberLooks, storedLooks } from "./partLooks.js";

export const UI_PARTS = Object.freeze([
  { id: "hud.gameMenu", name: "Game menu button", group: "The game's screen", box: [12, 12, 44, 44] },
  { id: "hud.date", name: "Date bar", group: "The game's screen", box: [1000, 12, 268, 52] },
  { id: "hud.events", name: "Events button", group: "The game's screen", box: [1008, 20, 36, 36] },
  { id: "hud.timeSkip", name: "Time skip button", group: "The game's screen", box: [1224, 20, 36, 36] },
  { id: "hud.country", name: "Country button", group: "The game's screen", box: [1212, 548, 56, 56] },
  { id: "hud.advisor", name: "Advisor button", group: "The game's screen", box: [1212, 616, 56, 56] },
  { id: "hud.mapModes", name: "Map views", group: "The game's screen", box: [1060, 676, 208, 36] },
  { id: "hud.diplomacy", name: "Diplomacy button", group: "The game's screen", box: [14, 654, 53, 53] },
  { id: "hud.actions", name: "Actions button", group: "The game's screen", box: [79, 654, 53, 53] },
  { id: "hud.rostra", name: "Rostra button", group: "The game's screen", box: [144, 654, 53, 53] },
  { id: "hud.search", name: "Search", group: "The game's screen", box: [214, 660, 44, 44] },
  { id: "hud.dateCountry", name: "Date bar: your country", group: "The game's screen", box: [1052, 20, 120, 16] },
  { id: "hud.dateText", name: "Date bar: the date", group: "The game's screen", box: [1052, 38, 120, 18] },
  { id: "hud.topBar", name: "Game name bar", group: "The game's screen", box: [62, 12, 290, 44] },
  { id: "hud.session", name: "Game name and country", group: "The game's screen", box: [62, 12, 230, 44] },
  { id: "hud.exit", name: "Leave the game button", group: "The game's screen", box: [300, 12, 44, 44] },
  { id: "hud.dock", name: "Bottom buttons tray", group: "The game's screen", box: [8, 648, 196, 64] },
  { id: "hud.diplomacyBadge", name: "Diplomacy button: unread count", group: "The game's screen", box: [52, 650, 18, 18] },
  { id: "hud.notifications", name: "Diplomatic notifications button", group: "The game's screen", box: [8, 596, 46, 40] },
  { id: "hud.mapModesBar", name: "Map views: the bar", group: "The game's screen", box: [1060, 676, 208, 36] },
  { id: "hud.mapPolitical", name: "Map views: political", group: "The game's screen", box: [1064, 680, 96, 28] },
  { id: "hud.mapDiplomatic", name: "Map views: diplomatic", group: "The game's screen", box: [1164, 680, 100, 28] },
  { id: "hud.mapLegendShow", name: "Map views: show the legend", group: "Map legend", box: [1030, 680, 28, 28] },
  { id: "hud.legend", name: "Map legend", group: "Map legend", box: [940, 380, 250, 280] },
  { id: "hud.legendHide", name: "Map legend: hide", group: "Map legend", box: [1160, 386, 24, 24] },
  { id: "hud.legendView", name: "Map legend: a view", group: "Map legend", box: [950, 416, 56, 26] },
  { id: "hud.legendAxis", name: "Map legend: a side of the view", group: "Map legend", box: [1010, 446, 56, 24] },
  { id: "hud.legendInstitution", name: "Map legend: institution list", group: "Map legend", box: [950, 446, 56, 24] },
  { id: "hud.legendEntry", name: "Map legend: an entry", group: "Map legend", box: [950, 476, 230, 22] },
  { id: "hud.legendWar", name: "Map legend: a war", group: "Map legend", box: [950, 502, 230, 22] },
  { id: "hud.legendClearFocus", name: "Map legend: show everything again", group: "Map legend", box: [950, 628, 110, 24] },
  { id: "hud.mapTooltip", name: "Map: country tooltip", group: "Notices and pop-ups", box: [560, 300, 200, 60] },
  { id: "hud.notice", name: "Notice at the top", group: "Notices and pop-ups", box: [440, 70, 400, 48] },
  { id: "hud.noticeClose", name: "Notice: close", group: "Notices and pop-ups", box: [808, 78, 24, 24] },
  { id: "hud.rating", name: "Rate the AI bar", group: "Notices and pop-ups", box: [440, 600, 400, 44] },
  { id: "hud.ratingScore", name: "Rate the AI: a score", group: "Notices and pop-ups", box: [520, 606, 28, 30] },
  { id: "hud.ratingDismiss", name: "Rate the AI: close", group: "Notices and pop-ups", box: [806, 606, 26, 30] },
  { id: "hud.storageNotice", name: "Saving problem notice", group: "Notices and pop-ups", box: [8, 120, 632, 40] },
  { id: "hud.storageRetry", name: "Saving problem notice: try again", group: "Notices and pop-ups", box: [560, 126, 70, 28] },
  { id: "hud.advisorQuestion", name: "Your advisor asks notice", group: "Notices and pop-ups", box: [854, 532, 336, 130] },
  { id: "hud.advisorQuestionOpen", name: "Your advisor asks notice: open", group: "Notices and pop-ups", box: [866, 618, 312, 38] },
  { id: "search.button", name: "Search: button", group: "Place search", box: [214, 660, 44, 44] },
  { id: "search.input", name: "Search: text box", group: "Place search", box: [258, 660, 180, 44] },
  { id: "search.go", name: "Search: go", group: "Place search", box: [440, 660, 44, 44] },
  { id: "search.results", name: "Search: results list", group: "Place search", box: [214, 420, 272, 240] },
  { id: "search.result", name: "Search: a result", group: "Place search", box: [214, 626, 272, 34] },
  { id: "diplomacy.close", name: "Diplomacy: close", group: "Diplomacy", box: [596, 86, 30, 30] },
  { id: "diplomacy.newChannel", name: "Diplomacy: new channel", group: "Diplomacy", box: [36, 150, 250, 34] },
  { id: "diplomacy.send", name: "Diplomacy: send", group: "Diplomacy", box: [586, 600, 36, 36] },
  { id: "diplomacy.window", name: "Diplomacy: window", group: "Diplomacy", box: [8, 76, 1088, 566] },
  { id: "diplomacy.header", name: "Diplomacy: header", group: "Diplomacy", box: [8, 76, 1088, 60] },
  { id: "diplomacy.title", name: "Diplomacy: title", group: "Diplomacy", box: [56, 88, 200, 24] },
  { id: "diplomacy.tabs", name: "Diplomacy: tabs", group: "Diplomacy", box: [20, 140, 360, 30] },
  { id: "diplomacy.tab", name: "Diplomacy: a tab", group: "Diplomacy", box: [20, 140, 110, 30] },
  { id: "diplomacy.sidebar", name: "Diplomacy: channel side", group: "Diplomacy", box: [8, 136, 300, 506] },
  { id: "diplomacy.sidebarHeading", name: "Diplomacy: channel side heading", group: "Diplomacy", box: [16, 140, 284, 44] },
  { id: "diplomacy.searchHeader", name: "Diplomacy: search heading", group: "Diplomacy", box: [16, 140, 600, 44] },
  { id: "diplomacy.search", name: "Diplomacy: search box", group: "Diplomacy", box: [16, 186, 284, 30] },
  { id: "diplomacy.unreadOnly", name: "Diplomacy: unread only", group: "Diplomacy", box: [16, 220, 110, 26] },
  { id: "diplomacy.markAllRead", name: "Diplomacy: mark all read", group: "Diplomacy", box: [180, 220, 120, 26] },
  { id: "diplomacy.channelList", name: "Diplomacy: channel list", group: "Diplomacy", box: [8, 250, 300, 350] },
  { id: "diplomacy.channelRow", name: "Diplomacy: a channel", group: "Diplomacy", box: [12, 254, 292, 58] },
  { id: "diplomacy.rowMarkRead", name: "Diplomacy: a channel: mark read", group: "Diplomacy", box: [240, 270, 26, 26] },
  { id: "diplomacy.rowDelete", name: "Diplomacy: a channel: delete", group: "Diplomacy", box: [270, 270, 26, 26] },
  { id: "diplomacy.empty", name: "Diplomacy: nothing here note", group: "Diplomacy", box: [60, 400, 200, 30] },
  { id: "diplomacy.thread", name: "Diplomacy: conversation", group: "Diplomacy", box: [308, 136, 788, 506] },
  { id: "diplomacy.threadHeader", name: "Diplomacy: conversation header", group: "Diplomacy", box: [308, 136, 788, 52] },
  { id: "diplomacy.back", name: "Diplomacy: back", group: "Diplomacy", box: [314, 146, 30, 30] },
  { id: "diplomacy.threadTitle", name: "Diplomacy: conversation title", group: "Diplomacy", box: [352, 146, 300, 22] },
  { id: "diplomacy.rename", name: "Diplomacy: rename", group: "Diplomacy", box: [660, 146, 24, 24] },
  { id: "diplomacy.renameBox", name: "Diplomacy: rename box", group: "Diplomacy", box: [352, 146, 260, 26] },
  { id: "diplomacy.renameSave", name: "Diplomacy: rename: save", group: "Diplomacy", box: [616, 146, 60, 26] },
  { id: "diplomacy.addCountry", name: "Diplomacy: add a country", group: "Diplomacy", box: [860, 146, 110, 28] },
  { id: "diplomacy.markRead", name: "Diplomacy: mark read", group: "Diplomacy", box: [980, 146, 30, 30] },
  { id: "diplomacy.delete", name: "Diplomacy: delete conversation", group: "Diplomacy", box: [1016, 146, 30, 30] },
  { id: "diplomacy.closeThread", name: "Diplomacy: close conversation", group: "Diplomacy", box: [1052, 146, 30, 30] },
  { id: "diplomacy.messages", name: "Diplomacy: message list", group: "Diplomacy", box: [308, 188, 788, 360] },
  { id: "diplomacy.earlier", name: "Diplomacy: show earlier messages", group: "Diplomacy", box: [600, 194, 200, 26] },
  { id: "diplomacy.message", name: "Diplomacy: message", group: "Diplomacy", box: [320, 240, 520, 60] },
  { id: "diplomacy.messageText", name: "Diplomacy: message text", group: "Diplomacy", box: [320, 240, 520, 44] },
  { id: "diplomacy.messageCopy", name: "Diplomacy: message: copy", group: "Diplomacy", box: [846, 244, 24, 24] },
  { id: "diplomacy.messageRetry", name: "Diplomacy: message: retry", group: "Diplomacy", box: [320, 304, 70, 24] },
  { id: "diplomacy.reactions", name: "Diplomacy: message reactions", group: "Diplomacy", box: [320, 304, 160, 22] },
  { id: "diplomacy.reaction", name: "Diplomacy: a reaction", group: "Diplomacy", box: [320, 304, 40, 22] },
  { id: "diplomacy.record", name: "Diplomacy: institution record line", group: "Diplomacy", box: [500, 330, 400, 24] },
  { id: "diplomacy.typing", name: "Diplomacy: someone is writing", group: "Diplomacy", box: [320, 360, 140, 34] },
  { id: "diplomacy.poll", name: "Diplomacy: vote card", group: "Diplomacy", box: [320, 400, 420, 110] },
  { id: "diplomacy.pollChoice", name: "Diplomacy: vote card: a choice", group: "Diplomacy", box: [330, 430, 400, 26] },
  { id: "diplomacy.demand", name: "Diplomacy: demand card", group: "Diplomacy", box: [320, 400, 420, 120] },
  { id: "diplomacy.demandAlternative", name: "Diplomacy: demand card: offer an alternative", group: "Diplomacy", box: [330, 470, 300, 26] },
  { id: "diplomacy.demandRevise", name: "Diplomacy: demand card: revise your demand", group: "Diplomacy", box: [330, 470, 300, 26] },
  { id: "diplomacy.outcome", name: "Diplomacy: membership outcome", group: "Diplomacy", box: [320, 400, 520, 70] },
  { id: "diplomacy.decision", name: "Diplomacy: membership decision button", group: "Diplomacy", box: [700, 520, 90, 26] },
  { id: "diplomacy.allianceCall", name: "Diplomacy: call to arms card", group: "Diplomacy", box: [320, 400, 420, 90] },
  { id: "diplomacy.allianceHonour", name: "Diplomacy: call to arms: honour", group: "Diplomacy", box: [330, 456, 160, 28] },
  { id: "diplomacy.allianceRefuse", name: "Diplomacy: call to arms: break the treaty", group: "Diplomacy", box: [496, 456, 160, 28] },
  { id: "diplomacy.peaceOffer", name: "Diplomacy: peace offer card", group: "Diplomacy", box: [320, 400, 420, 110] },
  { id: "diplomacy.peaceAccept", name: "Diplomacy: peace offer: accept", group: "Diplomacy", box: [330, 474, 100, 28] },
  { id: "diplomacy.peaceDecline", name: "Diplomacy: peace offer: decline", group: "Diplomacy", box: [436, 474, 100, 28] },
  { id: "diplomacy.peaceForm", name: "Diplomacy: peace terms form", group: "Diplomacy", box: [316, 360, 772, 180] },
  { id: "diplomacy.peaceField", name: "Diplomacy: peace terms: a field", group: "Diplomacy", box: [324, 372, 756, 28] },
  { id: "diplomacy.peaceCancel", name: "Diplomacy: peace terms: cancel", group: "Diplomacy", box: [900, 504, 80, 28] },
  { id: "diplomacy.peaceSend", name: "Diplomacy: peace terms: send", group: "Diplomacy", box: [986, 504, 94, 28] },
  { id: "diplomacy.peaceOpenChat", name: "Diplomacy: propose peace in the chat", group: "Diplomacy", box: [930, 300, 200, 26] },
  { id: "diplomacy.treatyOffer", name: "Diplomacy: treaty card", group: "Diplomacy", box: [320, 400, 420, 130] },
  { id: "diplomacy.treatySign", name: "Diplomacy: treaty: sign", group: "Diplomacy", box: [330, 494, 90, 28] },
  { id: "diplomacy.treatyDecline", name: "Diplomacy: treaty: decline", group: "Diplomacy", box: [426, 494, 90, 28] },
  { id: "diplomacy.treatyWithdraw", name: "Diplomacy: treaty: withdraw", group: "Diplomacy", box: [522, 494, 90, 28] },
  { id: "diplomacy.treatyForm", name: "Diplomacy: treaty form", group: "Diplomacy", box: [316, 380, 772, 160] },
  { id: "diplomacy.treatyField", name: "Diplomacy: treaty form: a field", group: "Diplomacy", box: [324, 392, 756, 28] },
  { id: "diplomacy.treatyCancel", name: "Diplomacy: treaty form: cancel", group: "Diplomacy", box: [900, 504, 80, 28] },
  { id: "diplomacy.treatySend", name: "Diplomacy: treaty form: send", group: "Diplomacy", box: [986, 504, 94, 28] },
  { id: "diplomacy.agreements", name: "Diplomacy: agreements in force", group: "Diplomacy", box: [320, 200, 520, 120] },
  { id: "diplomacy.agreement", name: "Diplomacy: an agreement in force", group: "Diplomacy", box: [328, 230, 504, 40] },
  { id: "diplomacy.agreementEnd", name: "Diplomacy: an agreement: end it", group: "Diplomacy", box: [760, 236, 66, 28] },
  { id: "diplomacy.dealForm", name: "Diplomacy: deal box", group: "Diplomacy", box: [316, 420, 772, 120] },
  { id: "diplomacy.dealBox", name: "Diplomacy: deal box: text box", group: "Diplomacy", box: [324, 430, 756, 60] },
  { id: "diplomacy.dealCancel", name: "Diplomacy: deal box: cancel", group: "Diplomacy", box: [900, 504, 80, 28] },
  { id: "diplomacy.dealSend", name: "Diplomacy: deal box: send", group: "Diplomacy", box: [986, 504, 94, 28] },
  { id: "diplomacy.composer", name: "Diplomacy: writing area", group: "Diplomacy", box: [308, 548, 788, 94] },
  { id: "diplomacy.mention", name: "Diplomacy: mention a country", group: "Diplomacy", box: [320, 554, 90, 22] },
  { id: "diplomacy.proposePeace", name: "Diplomacy: propose peace", group: "Diplomacy", box: [318, 596, 34, 34] },
  { id: "diplomacy.proposeTreaty", name: "Diplomacy: propose a treaty", group: "Diplomacy", box: [356, 596, 34, 34] },
  { id: "diplomacy.callVote", name: "Diplomacy: call a vote", group: "Diplomacy", box: [394, 596, 34, 34] },
  { id: "diplomacy.demandToggle", name: "Diplomacy: make it a demand", group: "Diplomacy", box: [432, 596, 34, 34] },
  { id: "diplomacy.proposeDeal", name: "Diplomacy: propose a deal", group: "Diplomacy", box: [470, 596, 34, 34] },
  { id: "diplomacy.textBox", name: "Diplomacy: text box", group: "Diplomacy", box: [510, 594, 540, 40] },
  { id: "diplomacy.voteQuestion", name: "Diplomacy: call a vote: question", group: "Diplomacy", box: [324, 440, 756, 28] },
  { id: "diplomacy.voteOptions", name: "Diplomacy: call a vote: choices", group: "Diplomacy", box: [324, 472, 756, 56] },
  { id: "diplomacy.voteCancel", name: "Diplomacy: call a vote: cancel", group: "Diplomacy", box: [900, 532, 80, 26] },
  { id: "diplomacy.voteCall", name: "Diplomacy: call a vote: start", group: "Diplomacy", box: [986, 532, 94, 26] },
  { id: "diplomacy.picker", name: "Diplomacy: country picker", group: "Diplomacy", box: [290, 90, 700, 540] },
  { id: "diplomacy.pickerTitle", name: "Diplomacy: country picker: title", group: "Diplomacy", box: [310, 104, 400, 30] },
  { id: "diplomacy.pickerClose", name: "Diplomacy: country picker: close", group: "Diplomacy", box: [944, 104, 30, 30] },
  { id: "diplomacy.pickerSearch", name: "Diplomacy: country picker: search box", group: "Diplomacy", box: [310, 150, 420, 34] },
  { id: "diplomacy.pickerChosen", name: "Diplomacy: country picker: a chosen country", group: "Diplomacy", box: [740, 152, 110, 28] },
  { id: "diplomacy.pickerList", name: "Diplomacy: country picker: list", group: "Diplomacy", box: [310, 200, 660, 360] },
  { id: "diplomacy.pickerCountry", name: "Diplomacy: country picker: a country", group: "Diplomacy", box: [318, 208, 150, 44] },
  { id: "diplomacy.pickerCancel", name: "Diplomacy: country picker: cancel", group: "Diplomacy", box: [760, 580, 90, 34] },
  { id: "diplomacy.pickerConfirm", name: "Diplomacy: country picker: start", group: "Diplomacy", box: [860, 580, 110, 34] },
  { id: "diplomacy.toasts", name: "Diplomacy: message pop-ups", group: "Diplomacy", box: [8, 70, 340, 200] },
  { id: "diplomacy.toast", name: "Diplomacy: a message pop-up", group: "Diplomacy", box: [8, 70, 340, 64] },
  { id: "diplomacy.toastDismiss", name: "Diplomacy: a message pop-up: close", group: "Diplomacy", box: [320, 76, 22, 22] },
  { id: "diplomacy.notifications", name: "Diplomacy: notification list", group: "Diplomacy", box: [8, 330, 340, 260] },
  { id: "diplomacy.notificationSound", name: "Diplomacy: notification list: sound", group: "Diplomacy", box: [230, 336, 30, 26] },
  { id: "diplomacy.notificationDesktop", name: "Diplomacy: notification list: desktop alerts", group: "Diplomacy", box: [264, 336, 40, 26] },
  { id: "diplomacy.notificationClear", name: "Diplomacy: notification list: clear", group: "Diplomacy", box: [308, 336, 36, 26] },
  { id: "diplomacy.notification", name: "Diplomacy: a notification", group: "Diplomacy", box: [12, 370, 332, 56] },
  { id: "diplomacy.byAdvisor", name: "Diplomacy: message: written by your advisor", group: "Diplomacy", box: [660, 236, 180, 14] },
  { id: "intel.window", name: "Intelligence: window", group: "Intelligence", box: [8, 136, 1088, 506] },
  { id: "intel.tabs", name: "Intelligence: tabs", group: "Intelligence", box: [8, 136, 1088, 44] },
  { id: "intel.tab", name: "Intelligence: a tab", group: "Intelligence", box: [16, 144, 110, 28] },
  { id: "intel.back", name: "Intelligence: back", group: "Intelligence", box: [16, 144, 30, 30] },
  { id: "intel.item", name: "Intelligence: a briefing item", group: "Intelligence", box: [16, 190, 700, 44] },
  { id: "intel.search", name: "Intelligence: country search box", group: "Intelligence", box: [16, 190, 280, 28] },
  { id: "intel.country", name: "Intelligence: a country", group: "Intelligence", box: [16, 224, 280, 36] },
  { id: "intel.newAgent", name: "Intelligence: send an agent", group: "Intelligence", box: [16, 590, 280, 40] },
  { id: "intel.dossier", name: "Intelligence: agent: open the dossier", group: "Intelligence", box: [760, 230, 80, 26] },
  { id: "intel.recall", name: "Intelligence: agent: recall", group: "Intelligence", box: [846, 230, 70, 26] },
  { id: "intel.focus", name: "Intelligence: agent: what to watch", group: "Intelligence", box: [320, 270, 200, 28] },
  { id: "intel.orderBox", name: "Intelligence: agent: order box", group: "Intelligence", box: [320, 304, 520, 28] },
  { id: "intel.order", name: "Intelligence: agent: give the order", group: "Intelligence", box: [846, 304, 120, 28] },
  { id: "intel.cancelOrder", name: "Intelligence: agent: cancel the order", group: "Intelligence", box: [846, 270, 120, 28] },
  { id: "intel.expel", name: "Intelligence: caught agent: expel", group: "Intelligence", box: [760, 360, 70, 26] },
  { id: "intel.turn", name: "Intelligence: caught agent: turn", group: "Intelligence", box: [836, 360, 130, 26] },
  { id: "intel.saveStory", name: "Intelligence: caught agent: save the cover story", group: "Intelligence", box: [972, 360, 70, 26] },
  { id: "intel.assessment", name: "Intelligence: an assessment", group: "Intelligence", box: [320, 400, 700, 48] },
  { id: "intel.intercept", name: "Intelligence: an intercepted message", group: "Intelligence", box: [320, 452, 700, 44] },
  { id: "intel.report", name: "Intelligence: an agent report", group: "Intelligence", box: [320, 500, 700, 48] },
  { id: "institutions.window", name: "Institutions: window", group: "Institutions", box: [8, 136, 1088, 506] },
  { id: "institutions.list", name: "Institutions: list", group: "Institutions", box: [8, 136, 1088, 506] },
  { id: "institutions.row", name: "Institutions: an institution", group: "Institutions", box: [16, 190, 1072, 56] },
  { id: "institutions.showFewer", name: "Institutions: show fewer", group: "Institutions", box: [980, 144, 100, 26] },
  { id: "institutions.header", name: "Institutions: header", group: "Institutions", box: [8, 136, 1088, 64] },
  { id: "institutions.back", name: "Institutions: back", group: "Institutions", box: [16, 152, 30, 30] },
  { id: "institutions.tabs", name: "Institutions: tabs", group: "Institutions", box: [8, 200, 1088, 34] },
  { id: "institutions.openAgenda", name: "Institutions: open the agenda", group: "Institutions", box: [900, 244, 180, 28] },
  { id: "institutions.decision", name: "Institutions: a decision", group: "Institutions", box: [16, 250, 860, 90] },
  { id: "institutions.decisionPositions", name: "Institutions: a decision: who voted how", group: "Institutions", box: [24, 310, 160, 24] },
  { id: "institutions.proposal", name: "Institutions: a proposal", group: "Institutions", box: [16, 250, 860, 130] },
  { id: "institutions.vote", name: "Institutions: a proposal: a vote", group: "Institutions", box: [24, 340, 70, 26] },
  { id: "institutions.voteSubmit", name: "Institutions: a proposal: cast the vote", group: "Institutions", box: [330, 340, 110, 26] },
  { id: "institutions.amend", name: "Institutions: a proposal: propose an amendment", group: "Institutions", box: [760, 340, 110, 26] },
  { id: "institutions.amendmentResolve", name: "Institutions: an amendment: accept or reject", group: "Institutions", box: [640, 310, 90, 24] },
  { id: "institutions.case", name: "Institutions: a membership case", group: "Institutions", box: [16, 390, 860, 70] },
  { id: "institutions.caseOpen", name: "Institutions: a membership case: open the talks", group: "Institutions", box: [640, 430, 110, 24] },
  { id: "institutions.caseRespond", name: "Institutions: a membership case: answer", group: "Institutions", box: [756, 430, 110, 24] },
  { id: "institutions.proposalTitle", name: "Institutions: new proposal: title", group: "Institutions", box: [16, 470, 860, 28] },
  { id: "institutions.proposalText", name: "Institutions: new proposal: text", group: "Institutions", box: [16, 502, 860, 56] },
  { id: "institutions.propose", name: "Institutions: new proposal: table it", group: "Institutions", box: [760, 564, 116, 28] },
  { id: "institutions.applyReason", name: "Institutions: apply to join: reason", group: "Institutions", box: [16, 470, 860, 56] },
  { id: "institutions.apply", name: "Institutions: apply to join", group: "Institutions", box: [760, 532, 116, 28] },
  { id: "institutions.inviteStatus", name: "Institutions: invite: as what", group: "Institutions", box: [16, 470, 200, 28] },
  { id: "institutions.invite", name: "Institutions: invite a country", group: "Institutions", box: [760, 470, 116, 28] },
  { id: "institutions.withdraw", name: "Institutions: withdraw", group: "Institutions", box: [760, 600, 116, 28] },
  { id: "institutions.reinstate", name: "Institutions: a member: reinstate", group: "Institutions", box: [900, 300, 110, 24] },
  { id: "institutions.pickSearch", name: "Institutions: country chooser: search box", group: "Institutions", box: [16, 470, 400, 28] },
  { id: "institutions.pickOption", name: "Institutions: country chooser: a country", group: "Institutions", box: [16, 500, 400, 26] },
  { id: "institutions.pickRemove", name: "Institutions: country chooser: remove a country", group: "Institutions", box: [420, 470, 22, 22] },
  { id: "institutions.foundForm", name: "Institutions: found an institution form", group: "Institutions", box: [8, 136, 1088, 506] },
  { id: "institutions.foundField", name: "Institutions: found an institution: a field", group: "Institutions", box: [24, 160, 500, 48] },
  { id: "institutions.foundCancel", name: "Institutions: found an institution: cancel", group: "Institutions", box: [880, 600, 90, 30] },
  { id: "actions.close", name: "Actions: close", group: "Actions", box: [596, 86, 30, 30] },
  { id: "actions.refresh", name: "Actions: new suggestions", group: "Actions", box: [520, 150, 100, 30] },
  { id: "actions.improve", name: "Actions: improve", group: "Actions", box: [400, 596, 100, 36] },
  { id: "actions.submit", name: "Actions: submit", group: "Actions", box: [512, 596, 110, 36] },
  { id: "actions.window", name: "Actions: window", group: "Actions", box: [8, 76, 632, 566] },
  { id: "actions.header", name: "Actions: header", group: "Actions", box: [8, 76, 632, 50] },
  { id: "actions.tabs", name: "Actions: tabs", group: "Actions", box: [16, 84, 300, 34] },
  { id: "actions.tab", name: "Actions: a tab", group: "Actions", box: [16, 86, 110, 30] },
  { id: "actions.body", name: "Actions: contents", group: "Actions", box: [8, 126, 632, 430] },
  { id: "actions.askAdvisor", name: "Actions: ask the advisor", group: "Actions", box: [28, 150, 480, 30] },
  { id: "actions.goal", name: "Actions: your goal", group: "Actions", box: [28, 190, 592, 60] },
  { id: "actions.goalToggle", name: "Actions: your goal: open or close", group: "Actions", box: [36, 196, 500, 26] },
  { id: "actions.goalEdit", name: "Actions: your goal: change", group: "Actions", box: [584, 196, 28, 26] },
  { id: "actions.goalSet", name: "Actions: set a goal", group: "Actions", box: [28, 190, 592, 34] },
  { id: "actions.goalEditor", name: "Actions: your goal: editor", group: "Actions", box: [28, 190, 592, 130] },
  { id: "actions.goalBox", name: "Actions: your goal: text box", group: "Actions", box: [36, 198, 576, 70] },
  { id: "actions.goalClear", name: "Actions: your goal: clear", group: "Actions", box: [380, 276, 70, 28] },
  { id: "actions.goalCancel", name: "Actions: your goal: cancel", group: "Actions", box: [456, 276, 70, 28] },
  { id: "actions.goalSave", name: "Actions: your goal: save", group: "Actions", box: [532, 276, 80, 28] },
  { id: "actions.goalProgress", name: "Actions: your goal: progress bar", group: "Actions", box: [36, 226, 480, 8] },
  { id: "actions.goalAssess", name: "Actions: your goal: assess progress", group: "Actions", box: [480, 222, 130, 28] },
  { id: "actions.goalAssessAgain", name: "Actions: your goal: assess again", group: "Actions", box: [588, 222, 24, 24] },
  { id: "actions.goalSummary", name: "Actions: your goal: assessment", group: "Actions", box: [36, 238, 560, 24] },
  { id: "actions.suggested", name: "Actions: suggestions", group: "Actions", box: [28, 260, 592, 150] },
  { id: "actions.sectionHeader", name: "Actions: a section heading", group: "Actions", box: [28, 260, 592, 30] },
  { id: "actions.suggestionCard", name: "Actions: a suggestion card", group: "Actions", box: [36, 294, 576, 100] },
  { id: "actions.suggestion", name: "Actions: a suggested action", group: "Actions", box: [44, 340, 560, 44] },
  { id: "actions.submitted", name: "Actions: your actions", group: "Actions", box: [28, 414, 592, 130] },
  { id: "actions.item", name: "Actions: one of your actions", group: "Actions", box: [36, 448, 576, 56] },
  { id: "actions.itemEdit", name: "Actions: one of your actions: edit", group: "Actions", box: [560, 456, 24, 24] },
  { id: "actions.itemDelete", name: "Actions: one of your actions: delete", group: "Actions", box: [588, 456, 24, 24] },
  { id: "actions.editor", name: "Actions: action editor", group: "Actions", box: [36, 448, 576, 150] },
  { id: "actions.editField", name: "Actions: action editor: a text box", group: "Actions", box: [44, 456, 560, 60] },
  { id: "actions.editCancel", name: "Actions: action editor: cancel", group: "Actions", box: [460, 560, 70, 28] },
  { id: "actions.editSave", name: "Actions: action editor: save", group: "Actions", box: [536, 560, 70, 28] },
  { id: "actions.failureNote", name: "Actions: AI problem note", group: "Actions", box: [28, 560, 400, 24] },
  { id: "actions.report", name: "Actions: AI problem note: report", group: "Actions", box: [440, 560, 90, 24] },
  { id: "actions.composer", name: "Actions: writing area", group: "Actions", box: [8, 566, 632, 76] },
  { id: "actions.textBox", name: "Actions: text box", group: "Actions", box: [28, 576, 360, 56] },
  { id: "actions.counter", name: "Actions: letter count", group: "Actions", box: [340, 614, 48, 14] },
  { id: "actions.itemExpand", name: "Actions: one of your actions: read it in full", group: "Actions", box: [44, 490, 140, 22] },
  { id: "actions.itemByAdvisor", name: "Actions: one of your actions: sent by your advisor", group: "Actions", box: [44, 474, 200, 14] },
  { id: "actions.itemOverdue", name: "Actions: one of your actions: overdue note", group: "Actions", box: [44, 512, 560, 40] },
  { id: "actions.moneyNote", name: "Actions: money involved note", group: "Actions", box: [28, 548, 592, 18] },
  { id: "projects.window", name: "Projects: window", group: "Projects", box: [8, 126, 632, 516] },
  { id: "projects.toolbar", name: "Projects: toolbar", group: "Projects", box: [8, 126, 632, 80] },
  { id: "projects.search", name: "Projects: search box", group: "Projects", box: [20, 134, 300, 30] },
  { id: "projects.tagButton", name: "Projects: filter by tag", group: "Projects", box: [330, 134, 130, 30] },
  { id: "projects.tagMenu", name: "Projects: tag list", group: "Projects", box: [330, 166, 220, 240] },
  { id: "projects.tagSearch", name: "Projects: tag list: search box", group: "Projects", box: [338, 174, 204, 26] },
  { id: "projects.tagClear", name: "Projects: tag list: all tags", group: "Projects", box: [338, 204, 204, 26] },
  { id: "projects.tagOption", name: "Projects: tag list: a tag", group: "Projects", box: [338, 232, 204, 26] },
  { id: "projects.showClosed", name: "Projects: sort order", group: "Projects", box: [470, 134, 150, 30] },
  { id: "projects.chip", name: "Projects: a filter", group: "Projects", box: [20, 170, 80, 26] },
  { id: "projects.new", name: "Projects: new project", group: "Projects", box: [20, 214, 130, 30] },
  { id: "projects.newName", name: "Projects: new project: name", group: "Projects", box: [20, 214, 592, 28] },
  { id: "projects.newPurpose", name: "Projects: new project: what it is for", group: "Projects", box: [20, 246, 592, 60] },
  { id: "projects.newVisibility", name: "Projects: new project: who sees it", group: "Projects", box: [20, 310, 200, 28] },
  { id: "projects.newPlan", name: "Projects: new project: plan it", group: "Projects", box: [500, 310, 112, 28] },
  { id: "projects.planCard", name: "Projects: a plan", group: "Projects", box: [20, 344, 592, 140] },
  { id: "projects.start", name: "Projects: a plan: start", group: "Projects", box: [500, 450, 104, 28] },
  { id: "projects.card", name: "Projects: a project", group: "Projects", box: [20, 260, 592, 150] },
  { id: "projects.pill", name: "Projects: a project: label", group: "Projects", box: [28, 268, 80, 20] },
  { id: "projects.funding", name: "Projects: a project: funding choice", group: "Projects", box: [28, 330, 70, 24] },
  { id: "projects.askAdvisor", name: "Projects: a project: ask the advisor", group: "Projects", box: [28, 372, 130, 26] },
  { id: "projects.counter", name: "Projects: a project: counter it", group: "Projects", box: [164, 372, 110, 26] },
  { id: "projects.expand", name: "Projects: a project: details", group: "Projects", box: [280, 372, 90, 26] },
  { id: "projects.plan", name: "Projects: a project: plan again", group: "Projects", box: [376, 372, 90, 26] },
  { id: "projects.visibility", name: "Projects: a project: who sees it", group: "Projects", box: [28, 402, 160, 26] },
  { id: "projects.abandon", name: "Projects: a project: abandon", group: "Projects", box: [500, 372, 104, 26] },
  { id: "projects.archive", name: "Projects: archive finished projects", group: "Projects", box: [20, 600, 180, 28] },
  { id: "projects.archivedPick", name: "Projects: archived projects list", group: "Projects", box: [210, 600, 260, 28] },
  { id: "projects.restore", name: "Projects: restore an archived project", group: "Projects", box: [480, 600, 130, 28] },
  { id: "projects.board", name: "Projects: the board", group: "Projects", box: [8, 126, 632, 516] },
  { id: "projects.boardTitle", name: "Projects: title", group: "Projects", box: [20, 134, 160, 24] },
  { id: "projects.finances", name: "Projects: government finances", group: "Projects", box: [20, 166, 170, 30] },
  { id: "projects.spending", name: "Projects: spending summary", group: "Projects", box: [20, 200, 600, 150] },
  { id: "projects.cashWarning", name: "Projects: cash warning", group: "Projects", box: [28, 300, 584, 40] },
  { id: "projects.title", name: "Projects: a project: title", group: "Projects", box: [28, 268, 400, 24] },
  { id: "projects.update", name: "Projects: a project: latest update", group: "Projects", box: [28, 300, 584, 40] },
  { id: "projects.effects", name: "Projects: a project: effects list", group: "Projects", box: [28, 340, 584, 40] },
  { id: "projects.effect", name: "Projects: a project: an effect", group: "Projects", box: [28, 340, 290, 18] },
  { id: "projects.plannedEffects", name: "Projects: a project: planned effects", group: "Projects", box: [28, 330, 584, 60] },
  { id: "projects.appliedEffects", name: "Projects: a project: effects it had", group: "Projects", box: [28, 330, 584, 60] },
  { id: "projects.milestones", name: "Projects: a project: milestones", group: "Projects", box: [28, 360, 584, 80] },
  { id: "projects.milestone", name: "Projects: a project: a milestone", group: "Projects", box: [28, 360, 584, 20] },
  { id: "projects.budget", name: "Projects: a project: spending limit", group: "Projects", box: [28, 410, 584, 40] },
  { id: "projects.budgetEdit", name: "Projects: a project: spending limit: edit", group: "Projects", box: [530, 414, 80, 26] },
  { id: "projects.budgetEditor", name: "Projects: a project: spending limit editor", group: "Projects", box: [28, 450, 584, 160] },
  { id: "projects.budgetCost", name: "Projects: a project: spending limit editor: new monthly cost", group: "Projects", box: [36, 510, 568, 28] },
  { id: "projects.budgetDays", name: "Projects: a project: spending limit editor: new length in days", group: "Projects", box: [36, 546, 568, 28] },
  { id: "projects.budgetApprove", name: "Projects: a project: spending limit editor: review or approve", group: "Projects", box: [420, 580, 184, 28] },
  { id: "projects.budgetLimit", name: "Projects: monthly spending limit", group: "Projects", box: [20, 330, 592, 40] },
  { id: "projects.budgetAmount", name: "Projects: monthly spending limit: amount", group: "Projects", box: [200, 334, 300, 30] },
  { id: "projects.budgetCurrency", name: "Projects: monthly spending limit: currency", group: "Projects", box: [506, 334, 100, 30] },
  { id: "projects.budgetChange", name: "Projects: a spending change to approve", group: "Projects", box: [28, 450, 584, 110] },
  { id: "projects.problem", name: "Projects: problem note", group: "Projects", box: [28, 560, 584, 24] },
  { id: "projects.planDetails", name: "Projects: a plan: details", group: "Projects", box: [28, 440, 130, 26] },
  { id: "projects.planEdit", name: "Projects: a plan: change it", group: "Projects", box: [400, 450, 90, 28] },
  { id: "projects.planDiscard", name: "Projects: a plan: discard it", group: "Projects", box: [496, 450, 90, 28] },
  { id: "projects.revision", name: "Projects: a plan: what to change", group: "Projects", box: [20, 490, 592, 60] },
  { id: "projects.replan", name: "Projects: a plan: plan it again", group: "Projects", box: [20, 556, 100, 28] },
  { id: "projects.replanCancel", name: "Projects: a plan: cancel the change", group: "Projects", box: [126, 556, 80, 28] },
  { id: "projects.newPage", name: "Projects: new project page", group: "Projects", box: [8, 126, 632, 516] },
  { id: "projects.newHeader", name: "Projects: new project: header", group: "Projects", box: [20, 134, 600, 34] },
  { id: "projects.newBack", name: "Projects: new project: back", group: "Projects", box: [490, 136, 130, 30] },
  { id: "projects.newForm", name: "Projects: new project: form", group: "Projects", box: [20, 176, 600, 300] },
  { id: "projects.newCancel", name: "Projects: new project: cancel", group: "Projects", box: [120, 380, 80, 28] },
  { id: "rostra.close", name: "Rostra: close", group: "Rostra", box: [596, 86, 30, 30] },
  { id: "rostra.compose", name: "Rostra: write a post", group: "Rostra", box: [552, 86, 34, 30] },
  { id: "rostra.post", name: "Rostra: post", group: "Rostra", box: [540, 250, 80, 32] },
  { id: "rostra.window", name: "Rostra: window", group: "Rostra", box: [140, 76, 496, 566] },
  { id: "rostra.header", name: "Rostra: header", group: "Rostra", box: [140, 76, 496, 54] },
  { id: "rostra.title", name: "Rostra: title", group: "Rostra", box: [196, 86, 160, 26] },
  { id: "rostra.feed", name: "Rostra: post list", group: "Rostra", box: [140, 130, 496, 460] },
  { id: "rostra.composer", name: "Rostra: writing area", group: "Rostra", box: [140, 130, 496, 170] },
  { id: "rostra.textBox", name: "Rostra: text box", group: "Rostra", box: [196, 156, 424, 60] },
  { id: "rostra.pollToggle", name: "Rostra: add a poll", group: "Rostra", box: [196, 254, 70, 28] },
  { id: "rostra.pollChoiceBox", name: "Rostra: poll: a choice box", group: "Rostra", box: [196, 200, 380, 28] },
  { id: "rostra.pollChoiceRemove", name: "Rostra: poll: remove a choice", group: "Rostra", box: [582, 202, 24, 24] },
  { id: "rostra.pollChoiceAdd", name: "Rostra: poll: add a choice", group: "Rostra", box: [196, 232, 100, 22] },
  { id: "rostra.quoteRemove", name: "Rostra: remove the quote", group: "Rostra", box: [600, 196, 22, 22] },
  { id: "rostra.counter", name: "Rostra: letter count", group: "Rostra", box: [470, 258, 60, 18] },
  { id: "rostra.postedNote", name: "Rostra: posted note", group: "Rostra", box: [140, 130, 496, 34] },
  { id: "rostra.postCard", name: "Rostra: a post", group: "Rostra", box: [140, 300, 496, 130] },
  { id: "rostra.postAuthor", name: "Rostra: a post: author", group: "Rostra", box: [196, 310, 200, 18] },
  { id: "rostra.postText", name: "Rostra: a post: text", group: "Rostra", box: [196, 336, 424, 50] },
  { id: "rostra.quote", name: "Rostra: a post: quote it", group: "Rostra", box: [196, 398, 50, 20] },
  { id: "rostra.quotedPost", name: "Rostra: a quoted post", group: "Rostra", box: [196, 360, 424, 60] },
  { id: "rostra.poll", name: "Rostra: a poll", group: "Rostra", box: [196, 340, 424, 110] },
  { id: "rostra.pollChoice", name: "Rostra: a poll: a choice", group: "Rostra", box: [206, 350, 404, 28] },
  { id: "rostra.empty", name: "Rostra: nothing here note", group: "Rostra", box: [160, 300, 456, 40] },
  { id: "rostra.refresh", name: "Rostra: refresh", group: "Rostra", box: [330, 360, 116, 34] },
  { id: "rostra.tabs", name: "Rostra: tabs", group: "Rostra", box: [140, 590, 496, 52] },
  { id: "rostra.tab", name: "Rostra: a tab", group: "Rostra", box: [140, 594, 124, 44] },
  { id: "rostra.search", name: "Rostra: search page", group: "Rostra", box: [140, 130, 496, 460] },
  { id: "rostra.searchBar", name: "Rostra: search bar", group: "Rostra", box: [154, 140, 468, 34] },
  { id: "rostra.searchBox", name: "Rostra: search box", group: "Rostra", box: [186, 144, 400, 26] },
  { id: "rostra.searchClear", name: "Rostra: search: clear", group: "Rostra", box: [592, 146, 22, 22] },
  { id: "rostra.searchResults", name: "Rostra: search: places list", group: "Rostra", box: [140, 180, 496, 200] },
  { id: "rostra.searchResult", name: "Rostra: search: a place", group: "Rostra", box: [140, 180, 496, 44] },
  { id: "rostra.placeHeader", name: "Rostra: a place: heading", group: "Rostra", box: [140, 180, 496, 48] },
  { id: "rostra.placeBack", name: "Rostra: a place: back", group: "Rostra", box: [500, 190, 70, 28] },
  { id: "rostra.placeRefresh", name: "Rostra: a place: refresh", group: "Rostra", box: [580, 190, 40, 28] },
  { id: "rostra.placeTabs", name: "Rostra: a place: tabs", group: "Rostra", box: [140, 228, 496, 34] },
  { id: "rostra.placeTab", name: "Rostra: a place: a tab", group: "Rostra", box: [140, 228, 248, 34] },
  { id: "rostra.trending", name: "Rostra: a place: trending", group: "Rostra", box: [140, 262, 496, 70] },
  { id: "rostra.trend", name: "Rostra: a place: a trend", group: "Rostra", box: [156, 292, 90, 22] },
  { id: "rostra.placePost", name: "Rostra: a place: a post", group: "Rostra", box: [140, 340, 496, 110] },
  { id: "rostra.like", name: "Rostra: a place: like a post", group: "Rostra", box: [330, 424, 60, 20] },
  { id: "rostra.retry", name: "Rostra: try again", group: "Rostra", box: [340, 400, 100, 30] },
  { id: "rostra.comments", name: "Rostra: a post: comments", group: "Rostra", box: [400, 398, 60, 20] },
  { id: "rostra.commentList", name: "Rostra: a post: comment list", group: "Rostra", box: [196, 424, 424, 120] },
  { id: "rostra.comment", name: "Rostra: a comment", group: "Rostra", box: [206, 424, 414, 50] },
  { id: "rostra.commentsRetry", name: "Rostra: comments: try again", group: "Rostra", box: [206, 470, 90, 26] },
  { id: "advisor.close", name: "Advisor: close", group: "Advisor", box: [1236, 14, 30, 30] },
  { id: "advisor.clear", name: "Advisor: clear the chat", group: "Advisor", box: [1196, 14, 30, 30] },
  { id: "advisor.send", name: "Advisor: send", group: "Advisor", box: [1226, 670, 38, 38] },
  { id: "advisor.window", name: "Advisor: window", group: "Advisor", box: [900, 0, 380, 720] },
  { id: "advisor.resizeHandle", name: "Advisor: resize handle", group: "Advisor", box: [900, 0, 10, 720] },
  { id: "advisor.header", name: "Advisor: header", group: "Advisor", box: [900, 0, 380, 56] },
  { id: "advisor.title", name: "Advisor: title", group: "Advisor", box: [932, 16, 120, 24] },
  { id: "advisor.contacts", name: "Advisor: who you talk to", group: "Advisor", box: [900, 56, 380, 44] },
  { id: "advisor.contactPicker", name: "Advisor: who you talk to: open the list", group: "Advisor", box: [908, 62, 270, 32] },
  { id: "advisor.newGroup", name: "Advisor: who you talk to: new group", group: "Advisor", box: [1184, 62, 40, 32] },
  { id: "advisor.newContact", name: "Advisor: who you talk to: new contact", group: "Advisor", box: [1228, 62, 40, 32] },
  { id: "advisor.contactList", name: "Advisor: contact list", group: "Advisor", box: [900, 100, 380, 260] },
  { id: "advisor.contactRow", name: "Advisor: a contact", group: "Advisor", box: [908, 108, 364, 40] },
  { id: "advisor.contactSelect", name: "Advisor: a contact: talk to them", group: "Advisor", box: [930, 108, 250, 40] },
  { id: "advisor.contactReorder", name: "Advisor: a contact: reorder", group: "Advisor", box: [908, 116, 20, 24] },
  { id: "advisor.contactEdit", name: "Advisor: a contact: edit", group: "Advisor", box: [1186, 114, 40, 28] },
  { id: "advisor.contactRetire", name: "Advisor: a contact: retire", group: "Advisor", box: [1230, 114, 40, 28] },
  { id: "advisor.retireCancel", name: "Advisor: retire: cancel", group: "Advisor", box: [920, 160, 80, 26] },
  { id: "advisor.retireConfirm", name: "Advisor: retire: confirm", group: "Advisor", box: [1006, 160, 100, 26] },
  { id: "advisor.showRetired", name: "Advisor: show retired contacts", group: "Advisor", box: [908, 330, 150, 26] },
  { id: "advisor.contactEditor", name: "Advisor: contact editor", group: "Advisor", box: [908, 150, 364, 300] },
  { id: "advisor.contactType", name: "Advisor: contact editor: type", group: "Advisor", box: [916, 160, 348, 28] },
  { id: "advisor.contactOffice", name: "Advisor: contact editor: office", group: "Advisor", box: [916, 196, 348, 28] },
  { id: "advisor.contactName", name: "Advisor: contact editor: name", group: "Advisor", box: [916, 232, 348, 28] },
  { id: "advisor.contactTitle", name: "Advisor: contact editor: title", group: "Advisor", box: [916, 268, 348, 28] },
  { id: "advisor.contactPersonality", name: "Advisor: contact editor: personality", group: "Advisor", box: [916, 304, 348, 70] },
  { id: "advisor.contactSave", name: "Advisor: contact editor: save", group: "Advisor", box: [916, 400, 90, 28] },
  { id: "advisor.contactReset", name: "Advisor: contact editor: restore defaults", group: "Advisor", box: [1100, 400, 160, 28] },
  { id: "advisor.editorCancel", name: "Advisor: contact editor: cancel", group: "Advisor", box: [1012, 400, 80, 28] },
  { id: "advisor.groupName", name: "Advisor: group editor: name", group: "Advisor", box: [916, 160, 348, 28] },
  { id: "advisor.groupMember", name: "Advisor: group editor: a member", group: "Advisor", box: [916, 200, 348, 24] },
  { id: "advisor.groupSave", name: "Advisor: group editor: save", group: "Advisor", box: [916, 360, 90, 28] },
  { id: "advisor.messages", name: "Advisor: message list", group: "Advisor", box: [900, 100, 380, 540] },
  { id: "advisor.earlier", name: "Advisor: show earlier messages", group: "Advisor", box: [1000, 108, 180, 26] },
  { id: "advisor.message", name: "Advisor: message", group: "Advisor", box: [912, 150, 356, 90] },
  { id: "advisor.speaker", name: "Advisor: message: who speaks", group: "Advisor", box: [912, 150, 160, 18] },
  { id: "advisor.messageText", name: "Advisor: message text", group: "Advisor", box: [912, 172, 356, 64] },
  { id: "advisor.thinking", name: "Advisor: advisor is thinking", group: "Advisor", box: [912, 560, 90, 30] },
  { id: "advisor.notice", name: "Advisor: document note", group: "Advisor", box: [912, 250, 356, 40] },
  { id: "advisor.noticeToggle", name: "Advisor: document note: show", group: "Advisor", box: [1200, 256, 60, 22] },
  { id: "advisor.retry", name: "Advisor: error: retry", group: "Advisor", box: [912, 300, 80, 26] },
  { id: "advisor.report", name: "Advisor: error: report", group: "Advisor", box: [998, 300, 90, 26] },
  { id: "advisor.errorDetails", name: "Advisor: error: details", group: "Advisor", box: [1094, 300, 80, 26] },
  { id: "advisor.chart", name: "Advisor: chart", group: "Advisor", box: [912, 250, 356, 200] },
  { id: "advisor.actionsCard", name: "Advisor: actions card", group: "Advisor", box: [912, 340, 356, 90] },
  { id: "advisor.openActions", name: "Advisor: actions card: open Actions", group: "Advisor", box: [1150, 348, 110, 24] },
  { id: "advisor.projectsCard", name: "Advisor: projects card", group: "Advisor", box: [912, 340, 356, 90] },
  { id: "advisor.openProjects", name: "Advisor: projects card: open Projects", group: "Advisor", box: [1150, 348, 110, 24] },
  { id: "advisor.projectsProblem", name: "Advisor: projects problem note", group: "Advisor", box: [912, 340, 356, 90] },
  { id: "advisor.projectsRetry", name: "Advisor: projects problem: retry", group: "Advisor", box: [920, 400, 70, 24] },
  { id: "advisor.projectsExcerpt", name: "Advisor: projects problem: details", group: "Advisor", box: [996, 400, 90, 24] },
  { id: "advisor.proposalCard", name: "Advisor: proposed action card", group: "Advisor", box: [912, 440, 356, 110] },
  { id: "advisor.proposalDiscuss", name: "Advisor: proposed action: discuss", group: "Advisor", box: [1010, 516, 80, 26] },
  { id: "advisor.proposalRemove", name: "Advisor: proposed action: remove", group: "Advisor", box: [1096, 516, 80, 26] },
  { id: "advisor.proposalAccept", name: "Advisor: proposed action: accept", group: "Advisor", box: [1182, 516, 80, 26] },
  { id: "advisor.proposalOpen", name: "Advisor: proposed action: open Actions", group: "Advisor", box: [1096, 516, 166, 26] },
  { id: "advisor.draftSend", name: "Advisor: send a drafted message", group: "Advisor", box: [912, 460, 200, 30] },
  { id: "advisor.deployPlace", name: "Advisor: place troops on the map", group: "Advisor", box: [912, 496, 200, 30] },
  { id: "advisor.councilAction", name: "Advisor: institution step", group: "Advisor", box: [912, 532, 200, 30] },
  { id: "advisor.composer", name: "Advisor: writing area", group: "Advisor", box: [900, 650, 380, 70] },
  { id: "advisor.textBox", name: "Advisor: text box", group: "Advisor", box: [912, 662, 266, 46] },
  { id: "advisor.mic", name: "Advisor: microphone", group: "Advisor", box: [1184, 670, 38, 38] },
  { id: "advisor.micCancel", name: "Advisor: speech download: cancel", group: "Advisor", box: [1060, 610, 80, 28] },
  { id: "advisor.micDownload", name: "Advisor: speech download: download", group: "Advisor", box: [1146, 610, 110, 28] },
  { id: "advisor.autopilotMenu", name: "Advisor: what your advisor handles", group: "Advisor", box: [960, 18, 170, 24] },
  { id: "advisor.autopilot", name: "Advisor: advisor runs my country switch", group: "Advisor", box: [1132, 18, 44, 24] },
  { id: "advisor.autopilotWindow", name: "Advisor: autopilot menu", group: "Advisor", box: [930, 50, 336, 400] },
  { id: "advisor.autopilotSwitch", name: "Advisor: autopilot menu: a switch", group: "Advisor", box: [938, 60, 320, 40] },
  { id: "advisor.autopilotDecision", name: "Advisor: autopilot menu: a way to decide", group: "Advisor", box: [938, 330, 320, 32] },
  { id: "advisor.question", name: "Advisor: a question", group: "Advisor", box: [912, 440, 356, 200] },
  { id: "advisor.questionPrevious", name: "Advisor: a question: previous", group: "Advisor", box: [1190, 448, 24, 24] },
  { id: "advisor.questionNext", name: "Advisor: a question: next", group: "Advisor", box: [1240, 448, 24, 24] },
  { id: "advisor.questionOptions", name: "Advisor: a question: options", group: "Advisor", box: [920, 500, 340, 100] },
  { id: "advisor.questionOption", name: "Advisor: a question: an option", group: "Advisor", box: [920, 500, 340, 40] },
  { id: "advisor.questionOther", name: "Advisor: a question: your own answer", group: "Advisor", box: [920, 604, 340, 32] },
  { id: "advisor.questionOtherBox", name: "Advisor: a question: your own answer: text box", group: "Advisor", box: [980, 604, 220, 32] },
  { id: "advisor.questionOtherSend", name: "Advisor: a question: your own answer: send", group: "Advisor", box: [1206, 604, 54, 32] },
  { id: "advisor.questionProblem", name: "Advisor: a question: problem note", group: "Advisor", box: [920, 640, 340, 20] },
  { id: "advisor.decided", name: "Advisor: you decided card", group: "Advisor", box: [912, 300, 356, 80] },
  { id: "advisor.carriedOut", name: "Advisor: done by your advisor card", group: "Advisor", box: [912, 340, 356, 80] },
  { id: "advisor.proposalMoney", name: "Advisor: proposed action: money involved", group: "Advisor", box: [920, 480, 340, 20] },
  { id: "advisor.requestKind", name: "Advisor: message: kind of request", group: "Advisor", box: [1060, 150, 200, 18] },
  { id: "advisor.requestKinds", name: "Advisor: kinds of request", group: "Advisor", box: [912, 620, 356, 30] },
  { id: "advisor.requestKindPick", name: "Advisor: a kind of request", group: "Advisor", box: [912, 620, 86, 30] },
  { id: "advisor.requestWaiting", name: "Advisor: request not finished note", group: "Advisor", box: [912, 560, 356, 40] },
  { id: "advisor.requestRetry", name: "Advisor: request not finished: retry", group: "Advisor", box: [1190, 566, 70, 26] },
  { id: "advisor.budgetLimitProblem", name: "Advisor: spending limit problem note", group: "Advisor", box: [912, 600, 356, 20] },
  { id: "advisor.budgetProblem", name: "Advisor: spending review problem note", group: "Advisor", box: [912, 420, 356, 20] },
  { id: "advisor.deployProblem", name: "Advisor: troop placement problem note", group: "Advisor", box: [912, 420, 356, 20] },
  { id: "advisor.plannedProject", name: "Advisor: planned project card", group: "Advisor", box: [912, 300, 356, 220] },
  { id: "advisor.plannedProblem", name: "Advisor: planned project: problem note", group: "Advisor", box: [920, 470, 340, 20] },
  { id: "advisor.plannedOpen", name: "Advisor: planned project: open Projects", group: "Advisor", box: [920, 490, 120, 26] },
  { id: "advisor.plannedStart", name: "Advisor: planned project: start", group: "Advisor", box: [920, 490, 160, 26] },
  { id: "advisor.statement", name: "Advisor: public statement", group: "Advisor", box: [912, 250, 356, 330] },
  { id: "advisor.statementHeader", name: "Advisor: public statement: header", group: "Advisor", box: [912, 250, 356, 30] },
  { id: "advisor.statementIssuer", name: "Advisor: public statement: who makes it", group: "Advisor", box: [920, 290, 340, 26] },
  { id: "advisor.statementAudience", name: "Advisor: public statement: audience", group: "Advisor", box: [920, 320, 340, 26] },
  { id: "advisor.statementRecipient", name: "Advisor: public statement: recipient", group: "Advisor", box: [920, 350, 340, 26] },
  { id: "advisor.statementTitle", name: "Advisor: public statement: title", group: "Advisor", box: [920, 380, 340, 26] },
  { id: "advisor.statementText", name: "Advisor: public statement: text", group: "Advisor", box: [920, 410, 340, 90] },
  { id: "advisor.statementReview", name: "Advisor: public statement: review it", group: "Advisor", box: [920, 520, 140, 28] },
  { id: "advisor.statementCancelEdit", name: "Advisor: public statement: stop editing", group: "Advisor", box: [1066, 520, 90, 28] },
  { id: "advisor.statementWords", name: "Advisor: public statement: its words", group: "Advisor", box: [920, 300, 340, 160] },
  { id: "advisor.statementAuthorize", name: "Advisor: public statement: authorize tick box", group: "Advisor", box: [920, 470, 20, 20] },
  { id: "advisor.statementEdit", name: "Advisor: public statement: edit", group: "Advisor", box: [920, 500, 100, 28] },
  { id: "advisor.statementPublish", name: "Advisor: public statement: publish", group: "Advisor", box: [1026, 500, 100, 28] },
  { id: "advisor.statementDiscuss", name: "Advisor: public statement: discuss", group: "Advisor", box: [920, 540, 90, 28] },
  { id: "advisor.statementWithdraw", name: "Advisor: public statement: cancel or withdraw", group: "Advisor", box: [1016, 540, 120, 28] },
  { id: "advisor.statementKeep", name: "Advisor: public statement: keep it published", group: "Advisor", box: [1142, 540, 116, 28] },
  { id: "advisor.statementStatus", name: "Advisor: public statement: status", group: "Advisor", box: [920, 572, 340, 20] },
  { id: "advisor.statementProblem", name: "Advisor: public statement problem note", group: "Advisor", box: [912, 590, 356, 20] },
  { id: "advisor.contactRules", name: "Advisor: contact editor: may read the scenario's rules", group: "Advisor", box: [916, 340, 20, 20] },
  { id: "panel.close", name: "Time skip and events: close", group: "Time skip", box: [1236, 76, 28, 28] },
  { id: "timeSkip.jump", name: "Time skip: a length to skip", group: "Time skip", box: [940, 130, 320, 40] },
  { id: "timeSkip.auto", name: "Time skip: auto", group: "Time skip", box: [940, 330, 320, 36] },
  { id: "timeSkip.custom", name: "Time skip: a length of your own", group: "Time skip", box: [1180, 380, 80, 34] },
  { id: "timeSkip.undo", name: "Time skip: undo", group: "Time skip", box: [940, 96, 90, 28] },
  { id: "panel.window", name: "Time skip and events: window", group: "Time skip", box: [930, 70, 340, 620] },
  { id: "panel.header", name: "Time skip and events: header", group: "Time skip", box: [930, 70, 340, 50] },
  { id: "panel.eyebrow", name: "Time skip and events: small heading", group: "Time skip", box: [944, 76, 200, 12] },
  { id: "panel.title", name: "Time skip and events: title", group: "Time skip", box: [944, 88, 200, 22] },
  { id: "panel.subtitle", name: "Time skip and events: line under the title", group: "Time skip", box: [944, 110, 260, 16] },
  { id: "panel.body", name: "Time skip and events: contents", group: "Time skip", box: [930, 120, 340, 570] },
  { id: "timeSkip.today", name: "Time skip: today's date", group: "Time skip", box: [1056, 130, 88, 26] },
  { id: "timeSkip.requestsToday", name: "Time skip: AI requests today", group: "Time skip", box: [1000, 430, 200, 40] },
  { id: "timeSkip.customRow", name: "Time skip: a length of your own: row", group: "Time skip", box: [1000, 376, 200, 40] },
  { id: "timeSkip.customAmount", name: "Time skip: a length of your own: number", group: "Time skip", box: [1006, 382, 54, 28] },
  { id: "timeSkip.customUnit", name: "Time skip: a length of your own: unit", group: "Time skip", box: [1064, 382, 80, 28] },
  { id: "timeSkip.customLanding", name: "Time skip: a length of your own: where it lands", group: "Time skip", box: [1000, 418, 200, 16] },
  { id: "timeSkip.sharedRound", name: "Time skip: shared game round note", group: "Time skip", box: [1000, 170, 200, 90] },
  { id: "timeSkip.sceneNote", name: "Time skip: scene in progress note", group: "Time skip", box: [1000, 130, 200, 80] },
  { id: "timeSkip.sceneOpen", name: "Time skip: scene in progress: return to it", group: "Time skip", box: [1040, 180, 120, 24] },
  { id: "timeSkip.offerNote", name: "Time skip: interactive event on offer note", group: "Time skip", box: [1000, 130, 200, 80] },
  { id: "timeSkip.offerOpen", name: "Time skip: interactive event on offer: play it", group: "Time skip", box: [1040, 180, 120, 24] },
  { id: "timeSkip.progress", name: "Time skip: progress", group: "Time skip", box: [940, 480, 320, 44] },
  { id: "timeSkip.cancel", name: "Time skip: cancel", group: "Time skip", box: [1190, 488, 60, 28] },
  { id: "timeSkip.error", name: "Time skip: problem note", group: "Time skip", box: [940, 530, 320, 50] },
  { id: "timeSkip.keptNotice", name: "Time skip: kept time skip note", group: "Time skip", box: [940, 530, 320, 110] },
  { id: "timeSkip.keptApply", name: "Time skip: kept time skip: apply", group: "Time skip", box: [948, 600, 150, 32] },
  { id: "timeSkip.keptDiscard", name: "Time skip: kept time skip: discard", group: "Time skip", box: [1104, 600, 150, 32] },
  { id: "timeSkip.heldNotice", name: "Time skip: held turn note", group: "Time skip", box: [940, 530, 320, 130] },
  { id: "timeSkip.heldRetry", name: "Time skip: held turn: try again", group: "Time skip", box: [948, 610, 90, 28] },
  { id: "timeSkip.heldContinue", name: "Time skip: held turn: continue without them", group: "Time skip", box: [1044, 610, 150, 28] },
  { id: "timeSkip.heldRetryAll", name: "Time skip: held turn: retry the whole skip", group: "Time skip", box: [948, 642, 140, 28] },
  { id: "timeSkip.heldKeep", name: "Time skip: held turn: keep it", group: "Time skip", box: [1094, 642, 130, 28] },
  { id: "timeSkip.heldCancel", name: "Time skip: held turn: cancel", group: "Time skip", box: [1200, 610, 56, 28] },
  { id: "timeSkip.heldDiscard", name: "Time skip: held turn: discard", group: "Time skip", box: [1140, 642, 116, 28] },
  { id: "timeSkip.speedNote", name: "Time skip: faster turns offer", group: "Time skip", box: [940, 530, 320, 130] },
  { id: "timeSkip.speedYes", name: "Time skip: faster turns: yes", group: "Time skip", box: [948, 620, 150, 32] },
  { id: "timeSkip.speedNo", name: "Time skip: faster turns: no", group: "Time skip", box: [1104, 620, 150, 32] },
  { id: "events.older", name: "Events: older turn", group: "Events", box: [940, 96, 32, 28] },
  { id: "events.newer", name: "Events: newer turn", group: "Events", box: [1100, 96, 32, 28] },
  { id: "events.rollback", name: "Events: go back to this turn", group: "Events", box: [1140, 96, 90, 28] },
  { id: "events.next", name: "Events: next event", group: "Events", box: [940, 640, 150, 36] },
  { id: "events.skipToEnd", name: "Events: show them all", group: "Events", box: [1100, 640, 160, 36] },
  { id: "events.intervene", name: "Events: intervene", group: "Events", box: [940, 596, 320, 36] },
  { id: "events.turnPicker", name: "Events: turn picker", group: "Events", box: [944, 96, 260, 28] },
  { id: "events.pastTurnNote", name: "Events: earlier turn note", group: "Events", box: [940, 126, 320, 30] },
  { id: "events.restoreWarning", name: "Events: restore point warning", group: "Events", box: [940, 126, 320, 60] },
  { id: "events.warning", name: "Events: warning", group: "Events", box: [940, 126, 320, 80] },
  { id: "events.report", name: "Events: warning: report", group: "Events", box: [948, 176, 120, 26] },
  { id: "events.list", name: "Events: event list", group: "Events", box: [940, 160, 320, 430] },
  { id: "events.filters", name: "Events: filters", group: "Events", box: [940, 160, 320, 28] },
  { id: "events.filter", name: "Events: a filter", group: "Events", box: [940, 160, 70, 24] },
  { id: "events.card", name: "Events: event card", group: "Events", box: [940, 194, 320, 200] },
  { id: "events.cardHeader", name: "Events: event card: top line", group: "Events", box: [940, 194, 320, 40] },
  { id: "events.pill", name: "Events: event card: date or note", group: "Events", box: [948, 200, 100, 24] },
  { id: "events.strike", name: "Events: event card: watch the strike", group: "Events", box: [1054, 200, 90, 24] },
  { id: "events.cardTitle", name: "Events: event card: title", group: "Events", box: [952, 260, 296, 20] },
  { id: "events.tag", name: "Events: event card: a tag", group: "Events", box: [952, 238, 60, 18] },
  { id: "events.link", name: "Events: event card: a place link", group: "Events", box: [1016, 238, 80, 18] },
  { id: "events.cardChanges", name: "Events: event card: what changed", group: "Events", box: [952, 290, 296, 60] },
  { id: "events.quote", name: "Events: event card: quotation", group: "Events", box: [952, 300, 296, 50] },
  { id: "events.document", name: "Events: event card: document", group: "Events", box: [952, 330, 296, 40] },
  { id: "events.documentToggle", name: "Events: event card: open the document", group: "Events", box: [952, 330, 296, 30] },
  { id: "events.offer", name: "Events: interactive event offer", group: "Events", box: [948, 356, 304, 60] },
  { id: "events.offerPlay", name: "Events: interactive event offer: play it out", group: "Events", box: [1060, 366, 100, 26] },
  { id: "events.offerPass", name: "Events: interactive event offer: let it pass", group: "Events", box: [1166, 366, 80, 26] },
  { id: "events.stopAsk", name: "Events: stop the round question", group: "Events", box: [940, 560, 320, 90] },
  { id: "events.stopConfirm", name: "Events: stop the round: stop here", group: "Events", box: [948, 616, 150, 28] },
  { id: "events.stopCancel", name: "Events: stop the round: keep going", group: "Events", box: [1104, 616, 150, 28] },
  { id: "events.filedToggle", name: "Events: events kept off the timeline", group: "Events", box: [940, 600, 320, 26] },
  { id: "events.filedCard", name: "Events: an event kept off the timeline", group: "Events", box: [940, 630, 320, 50] },
  { id: "events.engineNote", name: "Events: what the engine changed", group: "Events", box: [940, 640, 320, 40] },
  { id: "events.engineNoteToggle", name: "Events: what the engine changed: open", group: "Events", box: [940, 640, 320, 30] },
  { id: "events.empty", name: "Events: nothing here note", group: "Events", box: [940, 200, 320, 80] },
  { id: "events.toolbar", name: "Events: reading toolbar", group: "Events", box: [940, 160, 320, 34] },
  { id: "events.readingModes", name: "Events: reading modes", group: "Events", box: [940, 160, 220, 30] },
  { id: "events.readingMode", name: "Events: a reading mode", group: "Events", box: [940, 160, 72, 30] },
  { id: "events.archiveSwitch", name: "Events: browse earlier events", group: "Events", box: [1160, 160, 100, 30] },
  { id: "events.search", name: "Events: search box", group: "Events", box: [940, 196, 320, 28] },
  { id: "events.index", name: "Events: event index", group: "Events", box: [940, 230, 110, 360] },
  { id: "events.indexJump", name: "Events: event index: jump to an event", group: "Events", box: [940, 254, 110, 26] },
  { id: "events.indexEntry", name: "Events: event index: an event", group: "Events", box: [940, 286, 110, 24] },
  { id: "events.archive", name: "Events: earlier events", group: "Events", box: [940, 196, 320, 440] },
  { id: "events.archiveSearch", name: "Events: earlier events: search box", group: "Events", box: [940, 230, 320, 28] },
  { id: "events.archiveKind", name: "Events: earlier events: category", group: "Events", box: [940, 262, 320, 28] },
  { id: "events.archiveNewer", name: "Events: earlier events: newer page", group: "Events", box: [940, 296, 80, 28] },
  { id: "events.archiveOlder", name: "Events: earlier events: older page", group: "Events", box: [1180, 296, 80, 28] },
  { id: "events.archiveList", name: "Events: earlier events: list", group: "Events", box: [940, 330, 320, 300] },
  { id: "events.tags", name: "Events: event card: tags", group: "Events", box: [952, 238, 296, 18] },
  { id: "events.readToggle", name: "Events: event card: show or hide details", group: "Events", box: [952, 360, 120, 24] },
  { id: "country.window", name: "Country: window", group: "Country", box: [900, 0, 380, 720] },
  { id: "country.resizeHandle", name: "Country: resize handle", group: "Country", box: [900, 0, 10, 720] },
  { id: "country.header", name: "Country: header", group: "Country", box: [900, 0, 380, 48] },
  { id: "country.title", name: "Country: title", group: "Country", box: [932, 14, 120, 20] },
  { id: "country.close", name: "Country: close", group: "Country", box: [1240, 10, 30, 30] },
  { id: "country.body", name: "Country: contents", group: "Country", box: [900, 48, 380, 672] },
  { id: "country.hero", name: "Country: name and flag", group: "Country", box: [916, 60, 348, 80] },
  { id: "country.flag", name: "Country: flag", group: "Country", box: [916, 60, 72, 50] },
  { id: "country.refreshMenu", name: "Country: refresh options", group: "Country", box: [1230, 64, 30, 26] },
  { id: "country.refreshOption", name: "Country: refresh options: a choice", group: "Country", box: [916, 150, 348, 30] },
  { id: "country.refreshEvery", name: "Country: refresh options: how often", group: "Country", box: [916, 184, 80, 26] },
  { id: "country.tabs", name: "Country: tabs", group: "Country", box: [900, 150, 380, 36] },
  { id: "country.tab", name: "Country: a tab", group: "Country", box: [900, 150, 95, 36] },
  { id: "country.content", name: "Country: page", group: "Country", box: [900, 186, 380, 534] },
  { id: "country.sectionTitle", name: "Country: a section heading", group: "Country", box: [916, 200, 348, 20] },
  { id: "country.statCard", name: "Country: a figure", group: "Country", box: [916, 226, 170, 54] },
  { id: "country.indexCard", name: "Country: an index", group: "Country", box: [916, 286, 348, 40] },
  { id: "country.intelligenceCard", name: "Country: intelligence service", group: "Country", box: [916, 330, 348, 50] },
  { id: "country.militaryCard", name: "Country: military", group: "Country", box: [916, 386, 348, 120] },
  { id: "country.retry", name: "Country: try again", group: "Country", box: [1020, 300, 110, 30] },
  { id: "country.charts", name: "Country: open the charts", group: "Country", box: [916, 660, 348, 34] },
  { id: "country.chartsWindow", name: "Country: charts window", group: "Country", box: [240, 80, 800, 560] },
  { id: "country.chartsClose", name: "Country: charts: close", group: "Country", box: [1000, 90, 30, 30] },
  { id: "country.chartsRange", name: "Country: charts: time range", group: "Country", box: [260, 130, 70, 26] },
  { id: "country.chartsMetric", name: "Country: charts: a figure", group: "Country", box: [260, 590, 100, 26] },
  { id: "country.diplomacySummary", name: "Country: relations summary", group: "Country", box: [916, 200, 348, 70] },
  { id: "country.diplomacyMetric", name: "Country: relations: a figure", group: "Country", box: [916, 210, 110, 50] },
  { id: "country.relationSearch", name: "Country: relations: search box", group: "Country", box: [916, 280, 220, 28] },
  { id: "country.relationSort", name: "Country: relations: sort", group: "Country", box: [1142, 280, 122, 28] },
  { id: "country.relationRow", name: "Country: relations: a country", group: "Country", box: [916, 314, 348, 40] },
  { id: "country.relationToggle", name: "Country: relations: a country, details", group: "Country", box: [916, 314, 300, 40] },
  { id: "country.relationOpen", name: "Country: relations: a country, open", group: "Country", box: [1200, 360, 64, 24] },
  { id: "country.puppetOpen", name: "Country: relations: a puppet state", group: "Country", box: [916, 400, 348, 30] },
  { id: "country.warEvent", name: "Country: a war: show its event", group: "Country", box: [1150, 440, 114, 24] },
  { id: "country.groupShow", name: "Country: a group here: show on the map", group: "Country", box: [916, 470, 170, 26] },
  { id: "country.groupTalk", name: "Country: a group here: talk", group: "Country", box: [1092, 470, 80, 26] },
  { id: "country.ranking", name: "Country: ranking", group: "Country", box: [916, 500, 348, 200] },
  { id: "country.rankingBy", name: "Country: ranking: by what", group: "Country", box: [916, 506, 200, 28] },
  { id: "country.rankingRow", name: "Country: ranking: a country", group: "Country", box: [916, 540, 348, 26] },
  { id: "country.rankingShowAll", name: "Country: ranking: show all", group: "Country", box: [916, 676, 120, 24] },
  { id: "country.reviewSource", name: "Country: review a figure's source", group: "Country", box: [924, 260, 160, 24] },
  { id: "country.statPending", name: "Country: a figure not read yet", group: "Country", box: [916, 226, 170, 54] },
  { id: "country.territoryNote", name: "Country: territory changed note", group: "Country", box: [916, 200, 348, 60] },
  { id: "country.reviewBaseline", name: "Country: review the mapped baseline", group: "Country", box: [924, 236, 220, 26] },
  { id: "country.legislature", name: "Country: legislature", group: "Country", box: [916, 200, 348, 140] },
  { id: "country.viewParliament", name: "Country: view parliament", group: "Country", box: [1130, 306, 126, 26] },
  { id: "country.parliamentWindow", name: "Country: parliament window", group: "Country", box: [240, 80, 800, 560] },
  { id: "country.parliamentHeader", name: "Country: parliament: header", group: "Country", box: [240, 80, 800, 70] },
  { id: "country.parliamentClose", name: "Country: parliament: close", group: "Country", box: [960, 96, 66, 30] },
  { id: "country.parliamentGroup", name: "Country: parliament: a group", group: "Country", box: [660, 170, 360, 32] },
  { id: "country.government", name: "Country: government", group: "Country", box: [916, 350, 348, 140] },
  { id: "country.landscape", name: "Country: political landscape", group: "Country", box: [916, 500, 348, 200] },
  { id: "country.landscapeView", name: "Country: political landscape: a view", group: "Country", box: [924, 510, 160, 26] },
  { id: "country.supportChart", name: "Country: party support chart", group: "Country", box: [924, 544, 332, 40] },
  { id: "country.supportParty", name: "Country: party support: a party", group: "Country", box: [924, 556, 60, 18] },
  { id: "country.partyRow", name: "Country: a party", group: "Country", box: [924, 590, 332, 40] },
  { id: "country.partyToggle", name: "Country: a party: details", group: "Country", box: [924, 590, 332, 40] },
  { id: "country.bloc", name: "Country: a power bloc", group: "Country", box: [924, 590, 332, 36] },
  { id: "country.blocDetail", name: "Country: a power bloc: details", group: "Country", box: [924, 630, 332, 80] },
  { id: "country.blocClose", name: "Country: a power bloc: close", group: "Country", box: [1236, 636, 16, 16] },
  { id: "country.partiesCompile", name: "Country: fill in the parties", group: "Country", box: [924, 650, 220, 28] },
  { id: "country.institutionLedger", name: "Country: institutions", group: "Country", box: [916, 500, 348, 140] },
  { id: "country.institutionsMore", name: "Country: institutions: show more", group: "Country", box: [924, 610, 120, 24] },
  { id: "country.intelligenceReport", name: "Country: intelligence assessment", group: "Country", box: [916, 500, 348, 160] },
  { id: "country.findingsMore", name: "Country: intelligence assessment: show more", group: "Country", box: [924, 630, 120, 24] },
  { id: "country.chartsHeader", name: "Country: charts: header", group: "Country", box: [240, 80, 800, 60] },
  { id: "country.chartsTitle", name: "Country: charts: title", group: "Country", box: [300, 88, 500, 40] },
  { id: "country.chartsList", name: "Country: charts: list of figures", group: "Country", box: [240, 140, 200, 500] },
  { id: "country.chartsSearch", name: "Country: charts: search box", group: "Country", box: [250, 176, 180, 28] },
  { id: "country.chartsPage", name: "Country: charts: the analysis", group: "Country", box: [440, 140, 400, 500] },
  { id: "country.chartsReadings", name: "Country: charts: readings", group: "Country", box: [450, 190, 380, 70] },
  { id: "country.chartsReading", name: "Country: charts: a reading", group: "Country", box: [450, 190, 180, 70] },
  { id: "country.chartsTrend", name: "Country: charts: trend chart", group: "Country", box: [450, 270, 380, 230] },
  { id: "country.chartsTable", name: "Country: charts: observations table", group: "Country", box: [450, 510, 380, 120] },
  { id: "country.chartsComposition", name: "Country: charts: a breakdown", group: "Country", box: [450, 190, 380, 440] },
  { id: "country.chartsSnapshot", name: "Country: charts: a breakdown's date", group: "Country", box: [700, 200, 120, 26] },
  { id: "country.chartsLook", name: "Country: charts: a breakdown's look", group: "Country", box: [460, 236, 70, 26] },
  { id: "country.chartsSnapshotPick", name: "Country: charts: a breakdown: a recorded date", group: "Country", box: [460, 560, 120, 26] },
  { id: "country.chartsManage", name: "Country: charts: management", group: "Country", box: [840, 140, 200, 500] },
  { id: "country.chartsRefresh", name: "Country: charts: auto-refresh", group: "Country", box: [848, 170, 184, 140] },
  { id: "country.chartsHistory", name: "Country: charts: campaign history", group: "Country", box: [848, 560, 184, 70] },
  { id: "country.sourceReview", name: "Country: charts: source review", group: "Country", box: [848, 320, 184, 220] },
  { id: "country.sourceReviewStart", name: "Country: charts: source review: choose the source", group: "Country", box: [856, 480, 168, 28] },
  { id: "country.sourceReviewApply", name: "Country: charts: source review: keep the game's values", group: "Country", box: [856, 480, 168, 28] },
  { id: "country.sourceReviewCancel", name: "Country: charts: source review: cancel", group: "Country", box: [856, 512, 80, 28] },
  { id: "country.sourceArchive", name: "Country: charts: archived source decisions", group: "Country", box: [848, 544, 184, 30] },
  { id: "countryCard.window", name: "Country card: window", group: "Country card", box: [8, 70, 340, 580] },
  { id: "countryCard.header", name: "Country card: header", group: "Country card", box: [8, 70, 340, 64] },
  { id: "countryCard.flag", name: "Country card: flag", group: "Country card", box: [20, 82, 56, 38] },
  { id: "countryCard.close", name: "Country card: close", group: "Country card", box: [310, 80, 28, 28] },
  { id: "countryCard.more", name: "Country card: show more", group: "Country card", box: [20, 140, 90, 22] },
  { id: "countryCard.eventSearch", name: "Country card: events: search box", group: "Country card", box: [20, 200, 220, 28] },
  { id: "countryCard.eventFilter", name: "Country card: events: filter", group: "Country card", box: [246, 200, 90, 28] },
  { id: "countryCard.event", name: "Country card: events: an event", group: "Country card", box: [20, 236, 316, 70] },
  { id: "countryCard.moreEvents", name: "Country card: events: show more", group: "Country card", box: [20, 540, 316, 28] },
  { id: "countryCard.advisorReport", name: "Country card: ask the advisor for a report", group: "Country card", box: [16, 600, 160, 36] },
  { id: "countryCard.openStats", name: "Country card: open the country panel", group: "Country card", box: [182, 600, 158, 36] },
  { id: "mapCard.region", name: "Map card: region card", group: "Map cards", box: [520, 240, 260, 220] },
  { id: "mapCard.regionClose", name: "Map card: region card: close", group: "Map cards", box: [750, 246, 22, 22] },
  { id: "mapCard.regionButton", name: "Map card: region card: a small button", group: "Map cards", box: [722, 246, 22, 22] },
  { id: "mapCard.regionCountry", name: "Map card: region card: country", group: "Map cards", box: [530, 400, 120, 26] },
  { id: "mapCard.regionTalk", name: "Map card: region card: talk", group: "Map cards", box: [656, 400, 110, 26] },
  { id: "mapCard.regionTalkGroup", name: "Map card: region card: talk to the group", group: "Map cards", box: [530, 430, 236, 26] },
  { id: "mapCard.unit", name: "Map card: unit card", group: "Map cards", box: [520, 240, 260, 200] },
  { id: "mapCard.unitClose", name: "Map card: unit card: close", group: "Map cards", box: [750, 246, 22, 22] },
  { id: "mapCard.unitRow", name: "Map card: unit card: a unit", group: "Map cards", box: [528, 300, 244, 30] },
  { id: "mapCard.unitOrders", name: "Map card: unit card: orders box", group: "Map cards", box: [528, 340, 244, 60] },
  { id: "mapCard.featureHeader", name: "Map card: place card: heading", group: "Map cards", box: [520, 240, 260, 50] },
  { id: "mapCard.featureClose", name: "Map card: place card: close", group: "Map cards", box: [750, 246, 22, 22] },
  { id: "mapCard.featureRegion", name: "Map card: place card: open the region", group: "Map cards", box: [528, 300, 244, 26] },
  { id: "mapCard.featureAccept", name: "Map card: place card: accept", group: "Map cards", box: [528, 400, 120, 28] },
  { id: "mapCard.featureMove", name: "Map card: place card: move", group: "Map cards", box: [654, 400, 118, 28] },
  { id: "forces.window", name: "Forces: window", group: "Forces", box: [8, 300, 300, 340] },
  { id: "forces.deployField", name: "Forces: deploy: a field", group: "Forces", box: [16, 350, 284, 26] },
  { id: "forces.deploy", name: "Forces: deploy", group: "Forces", box: [16, 440, 284, 30] },
  { id: "forces.unit", name: "Forces: a unit", group: "Forces", box: [16, 480, 250, 30] },
  { id: "forces.unitEdit", name: "Forces: a unit: edit", group: "Forces", box: [270, 480, 30, 30] },
  { id: "forces.editField", name: "Forces: unit editor: a field", group: "Forces", box: [16, 514, 284, 26] },
  { id: "forces.editSave", name: "Forces: unit editor: save", group: "Forces", box: [16, 600, 100, 28] },
  { id: "forces.editMove", name: "Forces: unit editor: move on the map", group: "Forces", box: [120, 600, 110, 28] },
  { id: "forces.editCancel", name: "Forces: unit editor: cancel", group: "Forces", box: [234, 600, 66, 28] },
  { id: "forces.modeBanner", name: "Forces: pick a target bar", group: "Forces", box: [440, 72, 400, 40] },
  { id: "forces.modeCancel", name: "Forces: pick a target: cancel", group: "Forces", box: [770, 78, 62, 28] },
  { id: "scene.window", name: "Interactive event: window", group: "Interactive event", box: [340, 90, 600, 540] },
  { id: "scene.header", name: "Interactive event: header", group: "Interactive event", box: [340, 90, 600, 60] },
  { id: "scene.title", name: "Interactive event: title", group: "Interactive event", box: [356, 100, 300, 24] },
  { id: "scene.close", name: "Interactive event: close", group: "Interactive event", box: [860, 102, 66, 30] },
  { id: "scene.timeline", name: "Interactive event: see it on the timeline", group: "Interactive event", box: [700, 160, 160, 26] },
  { id: "scene.beat", name: "Interactive event: a move and what followed", group: "Interactive event", box: [356, 200, 568, 90] },
  { id: "scene.takeBack", name: "Interactive event: take a move back", group: "Interactive event", box: [830, 206, 86, 22] },
  { id: "scene.choice", name: "Interactive event: a choice", group: "Interactive event", box: [356, 300, 568, 34] },
  { id: "scene.moveBox", name: "Interactive event: your own move: text box", group: "Interactive event", box: [356, 420, 460, 34] },
  { id: "scene.play", name: "Interactive event: your own move: play", group: "Interactive event", box: [822, 420, 102, 34] },
  { id: "scene.end", name: "Interactive event: end the scene", group: "Interactive event", box: [356, 580, 180, 32] },
  { id: "scene.setAside", name: "Interactive event: set the scene aside", group: "Interactive event", box: [542, 580, 150, 32] },
  { id: "scene.angleBox", name: "Interactive event: your angle: text box", group: "Interactive event", box: [356, 400, 568, 60] },
  { id: "scene.begin", name: "Interactive event: play it out", group: "Interactive event", box: [356, 470, 130, 34] },
  { id: "scene.letPass", name: "Interactive event: let it pass", group: "Interactive event", box: [492, 470, 120, 34] },
  { id: "gameMenu.window", name: "Game menu: window", group: "Game menu", box: [390, 110, 500, 500] },
  { id: "gameMenu.header", name: "Game menu: header", group: "Game menu", box: [390, 110, 500, 60] },
  { id: "gameMenu.title", name: "Game menu: title", group: "Game menu", box: [444, 122, 300, 22] },
  { id: "gameMenu.close", name: "Game menu: close", group: "Game menu", box: [850, 124, 30, 30] },
  { id: "gameMenu.tabs", name: "Game menu: tabs", group: "Game menu", box: [404, 180, 472, 40] },
  { id: "gameMenu.tab", name: "Game menu: a tab", group: "Game menu", box: [408, 184, 114, 32] },
  { id: "gameMenu.body", name: "Game menu: page", group: "Game menu", box: [404, 230, 472, 366] },
  { id: "gameMenu.panelTitle", name: "Game menu: page heading", group: "Game menu", box: [404, 234, 300, 20] },
  { id: "gameMenu.session", name: "Game menu: current session", group: "Game menu", box: [404, 270, 472, 110] },
  { id: "gameMenu.action", name: "Game menu: a menu entry", group: "Game menu", box: [404, 390, 230, 70] },
  { id: "gameMenu.communityLink", name: "Game menu: community link", group: "Game menu", box: [404, 470, 230, 70] },
  { id: "gameMenu.socialLink", name: "Game menu: social link", group: "Game menu", box: [404, 560, 40, 30] },
  { id: "gameMenu.dropdown", name: "Game menu: drop-down list", group: "Game menu", box: [8, 64, 240, 120] },
  { id: "gameMenu.dropdownOpen", name: "Game menu: drop-down list: game menu", group: "Game menu", box: [12, 68, 232, 36] },
  { id: "gameMenu.dropdownPlayers", name: "Game menu: drop-down list: players", group: "Game menu", box: [12, 106, 232, 36] },
  { id: "gameMenu.settingsWindow", name: "Game menu: settings window", group: "Game menu", box: [140, 60, 1000, 600] },
  { id: "gameMenu.settingsHeader", name: "Game menu: settings: header", group: "Game menu", box: [140, 60, 1000, 60] },
  { id: "gameMenu.settingsBack", name: "Game menu: settings: back", group: "Game menu", box: [152, 74, 32, 32] },
  { id: "gameMenu.settingsClose", name: "Game menu: settings: close", group: "Game menu", box: [1096, 74, 32, 32] },
  { id: "gameMenu.settingsNav", name: "Game menu: settings: section list", group: "Game menu", box: [140, 120, 235, 540] },
  { id: "gameMenu.settingsTab", name: "Game menu: settings: a section", group: "Game menu", box: [148, 130, 219, 40] },
  { id: "gameMenu.settingsBody", name: "Game menu: settings: page", group: "Game menu", box: [375, 120, 765, 540] },
  { id: "gameMenu.section", name: "Game menu: settings: a block", group: "Game menu", box: [395, 140, 725, 200] },
  { id: "gameMenu.sectionTitle", name: "Game menu: settings: a block heading", group: "Game menu", box: [411, 152, 300, 22] },
  { id: "gameMenu.switch", name: "Game menu: settings: a switch", group: "Game menu", box: [411, 200, 693, 40] },
  { id: "gameMenu.field", name: "Game menu: settings: a text box", group: "Game menu", box: [411, 250, 693, 36] },
  { id: "gameMenu.fieldReveal", name: "Game menu: settings: show or hide a key", group: "Game menu", box: [1068, 254, 30, 28] },
  { id: "finance.window", name: "Government finances: window", group: "Government finances", box: [8, 126, 632, 516] },
  { id: "finance.header", name: "Government finances: header", group: "Government finances", box: [8, 126, 632, 60] },
  { id: "finance.title", name: "Government finances: title", group: "Government finances", box: [26, 136, 220, 22] },
  { id: "finance.back", name: "Government finances: back to projects", group: "Government finances", box: [490, 140, 130, 30] },
  { id: "finance.status", name: "Government finances: status note", group: "Government finances", box: [26, 196, 596, 36] },
  { id: "finance.changed", name: "Government finances: campaign changed note", group: "Government finances", box: [26, 196, 596, 80] },
  { id: "finance.refresh", name: "Government finances: refresh", group: "Government finances", box: [26, 240, 130, 30] },
  { id: "finance.tabs", name: "Government finances: tabs", group: "Government finances", box: [26, 196, 400, 32] },
  { id: "finance.tab", name: "Government finances: a tab", group: "Government finances", box: [26, 196, 130, 32] },
  { id: "finance.borrow", name: "Government finances: borrow money", group: "Government finances", box: [26, 238, 290, 34] },
  { id: "finance.reviewLoan", name: "Government finances: review a recorded loan", group: "Government finances", box: [326, 238, 296, 34] },
  { id: "finance.cashFlow", name: "Government finances: monthly cash flow", group: "Government finances", box: [26, 400, 596, 70] },
  { id: "finance.capacity", name: "Government finances: project spending capacity", group: "Government finances", box: [26, 480, 596, 70] },
  { id: "finance.askAdvisor", name: "Government finances: discuss with the advisor", group: "Government finances", box: [26, 560, 240, 30] },
  { id: "finance.empty", name: "Government finances: nothing here note", group: "Government finances", box: [26, 596, 596, 30] },
  { id: "finance.obligations", name: "Government finances: agreements and obligations", group: "Government finances", box: [26, 596, 596, 40] },
  { id: "finance.nextMaturity", name: "Government finances: next loan due", group: "Government finances", box: [26, 600, 596, 36] },
  { id: "finance.viewAgreements", name: "Government finances: view agreements", group: "Government finances", box: [26, 600, 150, 30] },
  { id: "finance.howItWorks", name: "Government finances: how funding works", group: "Government finances", box: [186, 600, 200, 30] },
  { id: "finance.agreement", name: "Government finances: an agreement", group: "Government finances", box: [26, 238, 596, 220] },
  { id: "finance.addEligible", name: "Government finances: an agreement: add an eligible project", group: "Government finances", box: [34, 400, 200, 28] },
  { id: "finance.funds", name: "Government finances: an agreement: funds", group: "Government finances", box: [34, 340, 580, 60] },
  { id: "finance.release", name: "Government finances: an agreement: release reserved funds", group: "Government finances", box: [42, 368, 140, 26] },
  { id: "finance.allocate", name: "Government finances: an agreement: allocate funds", group: "Government finances", box: [42, 368, 120, 26] },
  { id: "finance.returnFunds", name: "Government finances: an agreement: record returned funds", group: "Government finances", box: [168, 368, 170, 26] },
  { id: "finance.restrictedSpend", name: "Government finances: an agreement: record restricted spending", group: "Government finances", box: [344, 368, 210, 26] },
  { id: "finance.disburse", name: "Government finances: an agreement: review a payment out", group: "Government finances", box: [34, 410, 180, 28] },
  { id: "finance.receipts", name: "Government finances: an agreement: receipt history", group: "Government finances", box: [34, 440, 580, 28] },
  { id: "finance.reviewSigned", name: "Government finances: review a signed agreement", group: "Government finances", box: [26, 600, 220, 30] },
  { id: "finance.historyRow", name: "Government finances: a transaction", group: "Government finances", box: [26, 238, 596, 80] },
  { id: "finance.historyProject", name: "Government finances: a transaction: view the project", group: "Government finances", box: [34, 286, 110, 26] },
  { id: "finance.historyAgreement", name: "Government finances: a transaction: view the agreement", group: "Government finances", box: [150, 286, 200, 26] },
  { id: "finance.historySource", name: "Government finances: a transaction: source event", group: "Government finances", box: [356, 286, 120, 26] },
  { id: "finance.showMore", name: "Government finances: show more", group: "Government finances", box: [26, 600, 120, 30] },
  { id: "finance.backToFinancing", name: "Government finances: back to financing", group: "Government finances", box: [26, 196, 150, 30] },
  { id: "finance.formTitle", name: "Government finances: page title", group: "Government finances", box: [186, 200, 300, 22] },
  { id: "finance.form", name: "Government finances: a form", group: "Government finances", box: [26, 238, 596, 200] },
  { id: "finance.field", name: "Government finances: a text box", group: "Government finances", box: [34, 270, 280, 30] },
  { id: "finance.choice", name: "Government finances: a choice list", group: "Government finances", box: [34, 310, 280, 30] },
  { id: "finance.textBox", name: "Government finances: a long text box", group: "Government finances", box: [34, 350, 580, 64] },
  { id: "finance.sourceSearch", name: "Government finances: find a source event", group: "Government finances", box: [34, 260, 580, 30] },
  { id: "finance.sourcePick", name: "Government finances: source event list", group: "Government finances", box: [34, 300, 580, 30] },
  { id: "finance.extract", name: "Government finances: read the terms with the AI", group: "Government finances", box: [34, 420, 230, 28] },
  { id: "finance.extractCancel", name: "Government finances: stop reading the terms", group: "Government finances", box: [270, 420, 80, 28] },
  { id: "finance.projectTick", name: "Government finances: an eligible project tick box", group: "Government finances", box: [34, 450, 20, 20] },
  { id: "finance.confirmTick", name: "Government finances: confirmation tick box", group: "Government finances", box: [26, 540, 20, 20] },
  { id: "finance.problem", name: "Government finances: problem note", group: "Government finances", box: [26, 566, 596, 30] },
  { id: "finance.save", name: "Government finances: confirm the record", group: "Government finances", box: [26, 600, 220, 32] },
  { id: "finance.borrowPage", name: "Government finances: borrow money page", group: "Government finances", box: [26, 196, 596, 430] },
  { id: "finance.borrowRequest", name: "Government finances: borrow: request", group: "Government finances", box: [26, 238, 596, 260] },
  { id: "finance.market", name: "Government finances: borrow: a market", group: "Government finances", box: [34, 270, 580, 30] },
  { id: "finance.borrowAmount", name: "Government finances: borrow: amount", group: "Government finances", box: [34, 346, 280, 30] },
  { id: "finance.borrowTerm", name: "Government finances: borrow: repayment term", group: "Government finances", box: [326, 346, 280, 30] },
  { id: "finance.requestOffer", name: "Government finances: borrow: request an offer", group: "Government finances", box: [34, 450, 220, 30] },
  { id: "finance.offer", name: "Government finances: borrow: the offer", group: "Government finances", box: [26, 238, 596, 340] },
  { id: "finance.acceptOffer", name: "Government finances: borrow: accept the offer", group: "Government finances", box: [34, 540, 240, 30] },
  { id: "finance.declineOffer", name: "Government finances: borrow: decline the offer", group: "Government finances", box: [284, 540, 120, 30] },
  { id: "finance.recordedPage", name: "Government finances: recorded loan page", group: "Government finances", box: [26, 196, 596, 430] },
  { id: "finance.recordedSource", name: "Government finances: recorded loan: source", group: "Government finances", box: [26, 238, 596, 180] },
  { id: "finance.recordedTerms", name: "Government finances: recorded loan: terms", group: "Government finances", box: [26, 428, 596, 200] },
  { id: "finance.review", name: "Government finances: recorded loan: review", group: "Government finances", box: [34, 590, 120, 30] },
  { id: "finance.recordedPreview", name: "Government finances: recorded loan: preview", group: "Government finances", box: [26, 238, 596, 300] },
  { id: "finance.previewBack", name: "Government finances: recorded loan: back", group: "Government finances", box: [250, 590, 90, 30] },
  { id: "treasury.card", name: "Treasury: card", group: "Treasury", box: [916, 230, 348, 260] },
  { id: "treasury.header", name: "Treasury: header", group: "Treasury", box: [916, 230, 348, 30] },
  { id: "treasury.title", name: "Treasury: title", group: "Treasury", box: [924, 236, 180, 20] },
  { id: "treasury.close", name: "Treasury: close", group: "Treasury", box: [1200, 234, 56, 24] },
  { id: "treasury.cash", name: "Treasury: cash", group: "Treasury", box: [924, 264, 330, 34] },
  { id: "treasury.balance", name: "Treasury: ordinary balance", group: "Treasury", box: [924, 304, 330, 60] },
  { id: "treasury.arrears", name: "Treasury: unpaid arrears", group: "Treasury", box: [924, 368, 330, 44] },
  { id: "treasury.obligations", name: "Treasury: payments owed", group: "Treasury", box: [924, 416, 330, 44] },
  { id: "treasury.rates", name: "Treasury: revenue and spending per 30 days", group: "Treasury", box: [924, 300, 330, 44] },
  { id: "treasury.assessOpening", name: "Treasury: assess the opening balance", group: "Treasury", box: [924, 464, 330, 28] },
  { id: "treasury.finances", name: "Treasury: government finances", group: "Treasury", box: [924, 464, 330, 28] },
  { id: "treasury.reviewRates", name: "Treasury: review future rates", group: "Treasury", box: [924, 496, 330, 28] },
  { id: "treasury.more", name: "Treasury: more details", group: "Treasury", box: [924, 528, 330, 28] },
  { id: "treasury.receipt", name: "Treasury: a settlement", group: "Treasury", box: [924, 560, 330, 120] },
  { id: "treasury.details", name: "Treasury: open the details", group: "Treasury", box: [1236, 240, 22, 22] },
  { id: "treasury.opening", name: "Treasury: opening review area", group: "Treasury", box: [916, 230, 348, 300] },
  { id: "treasury.classified", name: "Treasury: another country's cash, classified", group: "Treasury", box: [916, 230, 170, 60] },
  { id: "treasury.summary", name: "Treasury: finances summary", group: "Treasury", box: [916, 230, 348, 170] },
  { id: "treasury.summaryDetails", name: "Treasury: finances summary: details", group: "Treasury", box: [924, 366, 160, 26] },
  { id: "treasury.summaryFinances", name: "Treasury: finances summary: government finances", group: "Treasury", box: [1092, 366, 164, 26] },
  { id: "treasury.budget", name: "Treasury: budget", group: "Treasury", box: [26, 400, 596, 220] },
  { id: "treasury.budgetSection", name: "Treasury: budget: a section", group: "Treasury", box: [26, 400, 596, 110] },
  { id: "treasury.budgetSide", name: "Treasury: budget: revenue or spending", group: "Treasury", box: [34, 440, 290, 120] },
  { id: "treasury.budgetLines", name: "Treasury: budget: lines", group: "Treasury", box: [34, 464, 290, 90] },
  { id: "treasury.budgetLine", name: "Treasury: budget: a line", group: "Treasury", box: [34, 464, 290, 26] },
  { id: "treasury.cashSide", name: "Treasury: cash flows: in or out", group: "Treasury", box: [34, 530, 290, 90] },
  { id: "treasury.previousEstimate", name: "Treasury: budget: previous estimate", group: "Treasury", box: [34, 560, 290, 24] },
  { id: "treasury.assessmentBasis", name: "Treasury: assessment basis", group: "Treasury", box: [34, 590, 290, 24] },
  { id: "treasury.uncertainty", name: "Treasury: uncertainty", group: "Treasury", box: [34, 590, 290, 24] },
  { id: "treasury.evidence", name: "Treasury: recorded evidence", group: "Treasury", box: [34, 590, 290, 24] },
  { id: "treasury.evidenceItem", name: "Treasury: a piece of evidence", group: "Treasury", box: [42, 616, 280, 22] },
  { id: "treasury.reviewBudget", name: "Treasury: review the budget estimate", group: "Treasury", box: [34, 590, 220, 28] },
  { id: "treasury.budgetReview", name: "Treasury: budget review", group: "Treasury", box: [26, 400, 596, 220] },
  { id: "treasury.openingReview", name: "Treasury: opening balance review", group: "Treasury", box: [916, 230, 348, 320] },
  { id: "treasury.rateReview", name: "Treasury: future rates review", group: "Treasury", box: [916, 230, 348, 360] },
  { id: "treasury.reviewHeader", name: "Treasury: a review: header", group: "Treasury", box: [916, 230, 348, 30] },
  { id: "treasury.reviewClose", name: "Treasury: a review: close", group: "Treasury", box: [1200, 234, 56, 24] },
  { id: "treasury.reviewRefresh", name: "Treasury: a review: refresh", group: "Treasury", box: [924, 290, 130, 26] },
  { id: "treasury.requestBudget", name: "Treasury: budget review: ask for an estimate", group: "Treasury", box: [34, 440, 220, 28] },
  { id: "treasury.requestOpening", name: "Treasury: opening review: ask for an estimate", group: "Treasury", box: [924, 320, 220, 28] },
  { id: "treasury.openingEstimate", name: "Treasury: opening review: the estimate", group: "Treasury", box: [924, 356, 330, 160] },
  { id: "treasury.rateEvent", name: "Treasury: future rates review: recorded event", group: "Treasury", box: [924, 290, 330, 28] },
  { id: "treasury.rateDate", name: "Treasury: future rates review: effective date", group: "Treasury", box: [924, 360, 330, 28] },
  { id: "treasury.rateRevenue", name: "Treasury: future rates review: revenue", group: "Treasury", box: [924, 410, 330, 28] },
  { id: "treasury.rateSpending", name: "Treasury: future rates review: ordinary spending", group: "Treasury", box: [924, 446, 330, 28] },
  { id: "treasury.ratePreview", name: "Treasury: future rates review: preview", group: "Treasury", box: [924, 482, 160, 28] },
  { id: "treasury.rateCheck", name: "Treasury: future rates review: the rates to confirm", group: "Treasury", box: [924, 516, 330, 100] },
  { id: "treasury.reviewTick", name: "Treasury: a review: accept tick box", group: "Treasury", box: [924, 590, 20, 20] },
  { id: "treasury.reviewConfirm", name: "Treasury: a review: confirm", group: "Treasury", box: [924, 616, 200, 28] },
  { id: "stats.sheet", name: "Statistics: the sheet", group: "Statistics", box: [916, 220, 348, 440] },
  { id: "stats.grid", name: "Statistics: the grid", group: "Statistics", box: [916, 220, 348, 440] },
  { id: "stats.cell", name: "Statistics: a cell", group: "Statistics", box: [916, 220, 170, 80] },
  { id: "stats.reading", name: "Statistics: a reading", group: "Statistics", box: [916, 220, 170, 80] },
  { id: "stats.chart", name: "Statistics: a reading's chart", group: "Statistics", box: [924, 260, 154, 34] },
  { id: "stats.composition", name: "Statistics: a breakdown", group: "Statistics", box: [916, 310, 348, 160] },
  { id: "stats.compositionLegend", name: "Statistics: a breakdown: its parts", group: "Statistics", box: [1080, 330, 176, 120] },
  { id: "stats.compositionEntry", name: "Statistics: a breakdown: a part", group: "Statistics", box: [1080, 330, 176, 20] },
  { id: "stats.changes", name: "Statistics: what changed", group: "Statistics", box: [916, 480, 348, 40] },
  { id: "stats.changesEmpty", name: "Statistics: what changed: nothing yet", group: "Statistics", box: [916, 480, 348, 60] },
  { id: "stats.change", name: "Statistics: what changed: an assessment", group: "Statistics", box: [924, 524, 332, 40] },
  { id: "stats.changeSources", name: "Statistics: what changed: sources", group: "Statistics", box: [932, 570, 316, 30] },
  { id: "stats.changeSource", name: "Statistics: what changed: a source event", group: "Statistics", box: [932, 604, 316, 26] },
  { id: "stats.baseline", name: "Statistics: economic baseline", group: "Statistics", box: [916, 300, 348, 200] },
  { id: "stats.baselineHeader", name: "Statistics: economic baseline: header", group: "Statistics", box: [916, 300, 348, 30] },
  { id: "stats.baselineReview", name: "Statistics: economic baseline: review", group: "Statistics", box: [924, 400, 330, 28] },
  { id: "stats.revaluation", name: "Statistics: economic baseline: revaluation", group: "Statistics", box: [924, 434, 330, 28] },
  { id: "stats.revalue", name: "Statistics: economic baseline: review a revaluation", group: "Statistics", box: [932, 466, 300, 28] },
  { id: "stats.baselineProposal", name: "Statistics: economic baseline: the proposal", group: "Statistics", box: [924, 400, 330, 200] },
  { id: "stats.baselineApprove", name: "Statistics: economic baseline: approve", group: "Statistics", box: [932, 610, 180, 28] },
  { id: "stats.baselineCancel", name: "Statistics: economic baseline: cancel", group: "Statistics", box: [1118, 610, 80, 28] },
  { id: "stats.territoryReview", name: "Statistics: territory reconciliation", group: "Statistics", box: [924, 400, 330, 220] },
  { id: "stats.territoryRetry", name: "Statistics: territory reconciliation: retry", group: "Statistics", box: [932, 460, 80, 28] },
  { id: "stats.territoryCancel", name: "Statistics: territory reconciliation: cancel", group: "Statistics", box: [1018, 460, 80, 28] },
  { id: "stats.territoryByHand", name: "Statistics: territory reconciliation: review by hand", group: "Statistics", box: [932, 494, 316, 28] },
  { id: "stats.territoryShowAll", name: "Statistics: territory reconciliation: show all", group: "Statistics", box: [940, 528, 20, 20] },
  { id: "stats.territoryRegions", name: "Statistics: territory reconciliation: the regions of a name", group: "Statistics", box: [940, 552, 300, 60] },
  { id: "stats.territoryNew", name: "Statistics: territory reconciliation: a new territory", group: "Statistics", box: [932, 552, 316, 120] },
  { id: "stats.territoryGroup", name: "Statistics: territory reconciliation: a new territory's economic group", group: "Statistics", box: [940, 580, 300, 26] },
  { id: "stats.territoryPopulation", name: "Statistics: territory reconciliation: a new territory's population", group: "Statistics", box: [940, 610, 300, 26] },
  { id: "stats.territoryIncome", name: "Statistics: territory reconciliation: a new territory's income per person", group: "Statistics", box: [940, 640, 300, 26] },
  { id: "stats.territoryTick", name: "Statistics: territory reconciliation: reviewed tick box", group: "Statistics", box: [932, 676, 20, 20] },
  { id: "stats.territorySubmit", name: "Statistics: territory reconciliation: review", group: "Statistics", box: [960, 676, 220, 28] },
  { id: "stats.territoryChanges", name: "Statistics: territory reconciliation: proposed changes", group: "Statistics", box: [924, 400, 330, 160] },
  { id: "lore.window", name: "Campaign lore: window", group: "Campaign lore", box: [240, 50, 800, 620] },
  { id: "lore.header", name: "Campaign lore: header", group: "Campaign lore", box: [240, 50, 800, 64] },
  { id: "lore.title", name: "Campaign lore: title", group: "Campaign lore", box: [260, 62, 300, 24] },
  { id: "lore.close", name: "Campaign lore: close", group: "Campaign lore", box: [960, 66, 64, 30] },
  { id: "lore.page", name: "Campaign lore: page", group: "Campaign lore", box: [240, 114, 800, 490] },
  { id: "lore.choices", name: "Campaign lore: what to include", group: "Campaign lore", box: [260, 170, 760, 200] },
  { id: "lore.which", name: "Campaign lore: which records", group: "Campaign lore", box: [276, 200, 728, 30] },
  { id: "lore.from", name: "Campaign lore: from date", group: "Campaign lore", box: [276, 244, 360, 30] },
  { id: "lore.to", name: "Campaign lore: to date", group: "Campaign lore", box: [644, 244, 360, 30] },
  { id: "lore.include", name: "Campaign lore: include a kind of record", group: "Campaign lore", box: [276, 286, 20, 20] },
  { id: "lore.preview", name: "Campaign lore: make the preview", group: "Campaign lore", box: [276, 330, 160, 30] },
  { id: "lore.changed", name: "Campaign lore: campaign changed note", group: "Campaign lore", box: [260, 376, 760, 24] },
  { id: "lore.previewList", name: "Campaign lore: preview", group: "Campaign lore", box: [260, 400, 760, 200] },
  { id: "lore.previous", name: "Campaign lore: preview: previous page", group: "Campaign lore", box: [260, 440, 90, 28] },
  { id: "lore.next", name: "Campaign lore: preview: next page", group: "Campaign lore", box: [930, 440, 90, 28] },
  { id: "lore.event", name: "Campaign lore: preview: an event", group: "Campaign lore", box: [260, 476, 760, 40] },
  { id: "lore.fullText", name: "Campaign lore: full text preview", group: "Campaign lore", box: [260, 524, 760, 28] },
  { id: "lore.textPrevious", name: "Campaign lore: full text: previous page", group: "Campaign lore", box: [260, 556, 90, 28] },
  { id: "lore.textNext", name: "Campaign lore: full text: next page", group: "Campaign lore", box: [930, 556, 90, 28] },
  { id: "lore.coverage", name: "Campaign lore: coverage and limits", group: "Campaign lore", box: [260, 556, 760, 28] },
  { id: "lore.chronicle", name: "Campaign lore: chronicle", group: "Campaign lore", box: [260, 400, 760, 200] },
  { id: "lore.chronicleWrite", name: "Campaign lore: chronicle: write it with the AI", group: "Campaign lore", box: [276, 480, 200, 30] },
  { id: "lore.chronicleCancel", name: "Campaign lore: chronicle: cancel", group: "Campaign lore", box: [482, 480, 80, 30] },
  { id: "lore.chronicleStatus", name: "Campaign lore: chronicle: status", group: "Campaign lore", box: [276, 516, 728, 20] },
  { id: "lore.chronicleSection", name: "Campaign lore: chronicle: a section", group: "Campaign lore", box: [276, 540, 728, 60] },
  { id: "lore.chronicleSources", name: "Campaign lore: chronicle: source index", group: "Campaign lore", box: [276, 560, 728, 24] },
  { id: "lore.chronicleDownload", name: "Campaign lore: chronicle: download", group: "Campaign lore", box: [276, 570, 160, 28] },
  { id: "lore.chronicleCopy", name: "Campaign lore: chronicle: copy", group: "Campaign lore", box: [442, 570, 140, 28] },
  { id: "lore.status", name: "Campaign lore: status", group: "Campaign lore", box: [260, 580, 760, 20] },
  { id: "lore.exportBar", name: "Campaign lore: export bar", group: "Campaign lore", box: [240, 606, 800, 64] },
  { id: "lore.downloadText", name: "Campaign lore: download as text", group: "Campaign lore", box: [260, 620, 180, 34] },
  { id: "lore.downloadData", name: "Campaign lore: download as data", group: "Campaign lore", box: [446, 620, 160, 34] },
  { id: "lore.copy", name: "Campaign lore: copy the record", group: "Campaign lore", box: [612, 620, 140, 34] },
  { id: "cheats.window", name: "Cheats: window", group: "Cheats", box: [140, 70, 1000, 580] },
  { id: "cheats.header", name: "Cheats: header", group: "Cheats", box: [140, 70, 1000, 54] },
  { id: "cheats.titleBar", name: "Cheats: title bar", group: "Cheats", box: [150, 76, 600, 42] },
  { id: "cheats.resetLayout", name: "Cheats: reset the layout", group: "Cheats", box: [1060, 82, 32, 30] },
  { id: "cheats.close", name: "Cheats: close", group: "Cheats", box: [1098, 82, 32, 30] },
  { id: "cheats.nav", name: "Cheats: sections", group: "Cheats", box: [140, 124, 220, 526] },
  { id: "cheats.search", name: "Cheats: search the tools", group: "Cheats", box: [150, 134, 200, 30] },
  { id: "cheats.section", name: "Cheats: a section", group: "Cheats", box: [150, 172, 200, 32] },
  { id: "cheats.page", name: "Cheats: page", group: "Cheats", box: [360, 124, 780, 526] },
  { id: "cheats.heading", name: "Cheats: page heading", group: "Cheats", box: [376, 134, 748, 50] },
  { id: "cheats.back", name: "Cheats: back to the tools", group: "Cheats", box: [376, 140, 32, 28] },
  { id: "cheats.directory", name: "Cheats: tool list", group: "Cheats", box: [376, 190, 748, 440] },
  { id: "cheats.toolGroup", name: "Cheats: a group of tools", group: "Cheats", box: [376, 190, 748, 200] },
  { id: "cheats.tool", name: "Cheats: a tool", group: "Cheats", box: [376, 230, 240, 60] },
  { id: "cheats.toolPage", name: "Cheats: a tool's page", group: "Cheats", box: [376, 190, 748, 440] },
  { id: "cheats.button", name: "Cheats: a tool's button", group: "Cheats", box: [390, 590, 140, 30] },
  { id: "cheats.field", name: "Cheats: a tool's field", group: "Cheats", box: [390, 240, 300, 30] },
  { id: "cheats.textBox", name: "Cheats: a tool's long text box", group: "Cheats", box: [390, 280, 700, 70] },
  { id: "cheats.choice", name: "Cheats: a tool's choice list", group: "Cheats", box: [390, 360, 300, 30] },
  { id: "cheats.countryPick", name: "Cheats: a tool's country list", group: "Cheats", box: [390, 200, 300, 30] },
  { id: "cheats.fold", name: "Cheats: a tool's fold-out section", group: "Cheats", box: [390, 400, 700, 30] },
  { id: "cheats.status", name: "Cheats: status", group: "Cheats", box: [376, 620, 748, 20] },
  { id: "cheats.resize", name: "Cheats: resize handle", group: "Cheats", box: [1130, 640, 10, 10] },
  { id: "cheats.clickNote", name: "Cheats: click the map note", group: "Cheats", box: [440, 72, 400, 44] },
  { id: "cheats.clickDone", name: "Cheats: click the map: done", group: "Cheats", box: [770, 80, 60, 28] },
  { id: "scene.transcriptOpen", name: "Interactive event: read the transcript", group: "Interactive event", box: [952, 330, 296, 44] },
  { id: "scene.transcript", name: "Interactive event: transcript window", group: "Interactive event", box: [240, 60, 800, 600] },
  { id: "scene.transcriptHeader", name: "Interactive event: transcript: header", group: "Interactive event", box: [240, 60, 800, 60] },
  { id: "scene.transcriptClose", name: "Interactive event: transcript: close", group: "Interactive event", box: [960, 74, 64, 30] },
  { id: "scene.transcriptSource", name: "Interactive event: transcript: source event", group: "Interactive event", box: [270, 180, 740, 30] },
  { id: "scene.transcriptMove", name: "Interactive event: transcript: a move", group: "Interactive event", box: [270, 260, 740, 140] },
  { id: "forces.deployForm", name: "Forces: deploy a unit", group: "Forces", box: [16, 330, 284, 140] },
  { id: "forces.unitList", name: "Forces: unit list", group: "Forces", box: [16, 476, 284, 160] },
  { id: "forces.editor", name: "Forces: unit editor", group: "Forces", box: [16, 510, 284, 130] },
  { id: "gameMenu.slider", name: "Game menu: settings: a slider", group: "Game menu", box: [411, 300, 693, 24] },
  { id: "gameMenu.sliderReset", name: "Game menu: settings: reset a slider", group: "Game menu", box: [990, 330, 110, 26] },
  { id: "gameMenu.colorField", name: "Game menu: settings: a colour", group: "Game menu", box: [411, 360, 340, 36] },
]);
export const UI_PART_IDS = Object.freeze(UI_PARTS.map((part) => part.id));
const BY_ID = new Map(UI_PARTS.map((part) => [part.id, part]));
const BY_NAME = new Map(UI_PARTS.map((part) => [part.name.toLowerCase(), part]));
export const uiPart = (id) => BY_ID.get(String(id ?? "")) ?? null;
export const uiPartByName = (name) => BY_NAME.get(String(name ?? "").trim().toLowerCase()) ?? null;

// The player's way out of a game, whatever its mods do: the game menu (its button, its drop-down,
// its window and its settings) and the leave-the-game button with the bar it sits in. A mod may
// read where they are and attach to them, but it never hides, moves, sizes, turns, fades,
// re-dresses or reprograms them (what its sprites say of them is ignored), never presses them,
// and never covers them: a click on one goes to the game even where a mod's sprite or a part a
// mod moved lies over it.
export const RESERVED_PART_IDS = Object.freeze(UI_PARTS.filter((part) => part.group === "Game menu" || ["hud.gameMenu", "hud.exit", "hud.topBar"].includes(part.id)).map((part) => part.id));
const RESERVED = new Set(RESERVED_PART_IDS);
export const isReservedPart = (id) => RESERVED.has(String(id ?? ""));

// --- the page's side -----------------------------------------------------------------

const ATTRIBUTE = "data-oh-part";
const STYLE_ID = "oh-part-overrides";
// (Its first version could hold a part where a mod had moved it, or the box around it: dropped unread.)
const LAYOUT_KEY = "oh:ui-part-layout:2";
const OLD_LAYOUT_KEY = "oh:ui-part-layout";
// How long a part a mod stopped changing is let settle (the game's buttons ease every change) before it is noted again.
const SETTLE_MS = 2000;
// The parts a mod stopped changing, and when.
let released = new Map();
// Set once the player has opened the mod editor's sprites board on this device: only then are the
// game's parts noted for it (rememberLayout).
const BOARD_OPENED_KEY = "oh:ui-part-board-opened";
// What a mod's own things on the page are marked with (its sprites' layer, the box on the map).
export const MOD_LAYER_ATTRIBUTE = "data-oh-mod-layer";
const RESERVED_SELECTOR = RESERVED_PART_IDS.map((id) => `[${ATTRIBUTE}="${id}"]`).join(", ");
// Only a part of the list is ever looked up, so no text of a mod's reaches a selector.
const elementOf = (id) => (typeof document === "undefined" || !BY_ID.has(String(id ?? "")) ? null : document.querySelector(`[${ATTRIBUTE}="${id}"]`));

let applied = new Map();
// The parts a mod's sprites changed now (whose rules are not empty).
let changed = new Set();

// Where the game put a part, before anything a mod did to it: its box's middle, in the sprites' measure.
export const partRect = (id) => {
  const element = elementOf(id);
  if (!element) return null;
  const box = element.getBoundingClientRect();
  if (!box.width && !box.height) return null;
  const moved = applied.get(id);
  const scale = (moved?.size ?? 100) / 100 || 1;
  const width = box.width / scale;
  const height = box.height / scale;
  return {
    x: box.left + box.width / 2 - window.innerWidth / 2 - (moved?.x ?? 0),
    y: window.innerHeight / 2 - (box.top + box.height / 2) - (moved?.y ?? 0),
    width,
    height,
    // How far the part's own content is scrolled: a sprite that scrolls with it reads this.
    scrollX: element.scrollLeft || 0,
    scrollY: element.scrollTop || 0,
  };
};

let pressing = false;
// A click handed on by the page itself (pressAt): never taken for the player's own.
let handing = false;
// The part does what it always does. Never one of the player's way out (RESERVED_PART_IDS).
export const pressPart = (id) => {
  if (isReservedPart(id)) return false;
  const element = elementOf(id);
  if (!element) return false;
  pressing = true;
  try {
    element.click();
  } finally {
    pressing = false;
  }
  return true;
};

// A click handed to what lies at a point of the page, as the pointer would make it: pressed and let
// go, then the click, each with the point, so a map's canvas or an icon's shape hears it as its own.
export const pressAt = (element, x, y) => {
  if (!element || typeof element.dispatchEvent !== "function" || typeof MouseEvent === "undefined") return false;
  const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, view: globalThis.window ?? null };
  const pointer = (type, buttons) => (typeof PointerEvent === "function"
    ? new PointerEvent(type, { ...base, buttons, pointerId: 1, pointerType: "mouse", isPrimary: true })
    : new MouseEvent(type, { ...base, buttons }));
  handing = true;
  try {
    element.dispatchEvent(pointer("pointerdown", 1));
    element.dispatchEvent(new MouseEvent("mousedown", { ...base, buttons: 1 }));
    element.dispatchEvent(pointer("pointerup", 0));
    element.dispatchEvent(new MouseEvent("mouseup", { ...base, buttons: 0 }));
    element.dispatchEvent(new MouseEvent("click", { ...base, buttons: 0, detail: 1 }));
  } finally {
    handing = false;
  }
  return true;
};
// Whether an event is one the page is handing on now, not the player's own: a click passed on to
// what lies under a see-through sprite (pressAt), or a mod pressing a game button by itself
// (pressPart: doNormalJob). Neither is held for a sprite, nor counted as the player's.
export const handedOn = () => handing || pressing;

// Whether an event was made by the pointer, at its point: a click made by the keyboard (or by a
// script) has no point of its own (its clientX and clientY are the screen's corner), only the
// element it was made on.
const madeByPointer = (event) => (event.type !== "click" && event.type !== "dblclick" && event.type !== "auxclick") || (event.detail ?? 0) > 0;

// Whether a mod's sprites may change how a part stands and what a click on it does: a part of the
// list, and not one of the player's way out, nor one holding one (`holds(id)`: the page looks).
export const modMayChange = (id, holds = () => false) => Boolean(uiPart(id)) && !isReservedPart(id) && !holds(String(id));

// The rules for one part as its sprite now stands, or "" when it stands as the game made it.
const ruleFor = (part) => {
  const selector = `[${ATTRIBUTE}="${part.part}"]`;
  const own = [];
  // Hidden, it keeps its place, as a sprite does: what stands beside it does not close the gap (the editor's
  // stage, which draws every part where it is, could not show that).
  if (part.shown === false) own.push("visibility: hidden !important");
  if (part.x || part.y) own.push(`translate: ${Math.round(part.x)}px ${Math.round(-part.y)}px`);
  if (part.size && part.size !== 100) own.push(`scale: ${part.size / 100}`);
  if (part.direction !== undefined && part.direction !== 90) own.push(`rotate: ${part.direction - 90}deg`);
  const filters = [];
  if (part.ghost) filters.push(`opacity(${Math.max(0, 100 - part.ghost)}%)`);
  if (part.brightness) filters.push(`brightness(${Math.max(0, 100 + part.brightness)}%)`);
  if (filters.length) own.push(`filter: ${filters.join(" ")}`);
  // Given a colour (setColor): its ground is that colour.
  if (/^#[0-9A-F]{6}$/.test(part.tint ?? "")) own.push(`background-color: ${part.tint} !important`);
  let rules = "";
  // Re-dressed: the picture in the button's own box, in place of what it showed.
  if (part.picture && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(part.picture)) {
    own.push(`background: url("${part.picture}") center / 100% 100% no-repeat !important`, "border-color: transparent !important", "box-shadow: none !important", "color: transparent !important");
    // What it showed is hidden, but never another part inside it: a window given a picture keeps its buttons.
    rules += `${selector} > *:not([${ATTRIBUTE}]):not(:has([${ATTRIBUTE}])) { visibility: hidden !important; }\n`;
  }
  return own.length ? `${selector} { ${own.join("; ")}; }\n${rules}` : rules;
};

// --- a part moved off what it stood on takes that ground with it -------------------------------
// Many of the game's buttons are near see-through: what the player sees of one is the dark glass
// of what holds it (the dock behind Diplomacy, Actions and Rostra). Moved out of that, over the
// map, it would all but vanish, though the editor (on its dark stage) showed it whole. So a part a
// mod moves past the edge of the nearest box that paints anything behind it is given that box's
// ground under its own: the box's colour with its own laid over it, as the page lays them, and the
// box's blur. Only that box's: what shows through it on the screen is not its parents' (the dock's
// parent is the whole screen, painted under the map, not over it). Inside its box a part is left as
// it is (it already stands on that ground).

// "rgb(1, 2, 3)" / "rgba(1, 2, 3, 0.5)" → [r, g, b, a], or null.
export const rgbaOf = (text) => {
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(String(text ?? "").trim());
  if (!match) return null;
  const alpha = match[4] === undefined ? 1 : match[4].endsWith("%") ? Number.parseFloat(match[4]) / 100 : Number(match[4]);
  const rgba = [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
  return rgba.every(Number.isFinite) ? rgba : null;
};
// `top` laid over `bottom` (both [r, g, b, a]), as the page composes them.
export const layOver = (top, bottom) => {
  const alpha = top[3] + bottom[3] * (1 - top[3]);
  if (alpha <= 0) return [0, 0, 0, 0];
  const channel = (index) => (top[index] * top[3] + bottom[index] * bottom[3] * (1 - top[3])) / alpha;
  return [channel(0), channel(1), channel(2), alpha];
};
const cssOf = ([r, g, b, a]) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.round(a * 1000) / 1000})`;
const MOST_GROUND_LAYERS = 12;

/**
 * The ground a part stands on: { colour: [r, g, b, a] (the part's own background laid over that of
 * the nearest ancestor that paints anything), backdrop: that ancestor's blur or "", box: its
 * rectangle } — or null where nothing behind it paints, or its own face is solid.
 * `styleOf(element)` and `rectOf(element)` are the page's (getComputedStyle,
 * getBoundingClientRect), handed in so this is tested without one.
 */
export const groundOf = (element, { styleOf, rectOf }) => {
  const own = rgbaOf(styleOf(element)?.backgroundColor) ?? [0, 0, 0, 0];
  if (own[3] >= 0.99) return null;
  let at = element?.parentElement ?? null;
  for (let step = 0; at && step < MOST_GROUND_LAYERS; step += 1, at = at.parentElement) {
    const style = styleOf(at);
    const layer = rgbaOf(style?.backgroundColor);
    const blur = String(style?.backdropFilter || style?.webkitBackdropFilter || "");
    const blurred = Boolean(blur) && blur !== "none";
    if (!(layer && layer[3] > 0) && !blurred) continue;
    return { colour: layer && layer[3] > 0 ? layOver(own, layer) : own, backdrop: blurred ? blur : "", box: rectOf(at) };
  }
  return null;
};
// Whether a box ({ left, top, width, height }) lies wholly inside another (a pixel's slack).
const inside = (box, outer) => box.left >= outer.left - 1 && box.top >= outer.top - 1 && box.left + box.width <= outer.left + outer.width + 1 && box.top + box.height <= outer.top + outer.height + 1;

/**
 * The rule that gives a moved part its ground, or "" — where it stands now is worked out from its
 * box less the move it shows at this moment (a move may still be sliding: the game's buttons ease
 * every change), plus the move the mod asks for.
 */
export const groundRule = (part, element, { styleOf, rectOf }) => {
  if (!element || !(part?.x || part?.y) || part.picture || part.tint || part.shown === false) return "";
  const ground = groundOf(element, { styleOf, rectOf });
  if (!ground) return "";
  const now = rectOf(element);
  const showing = String(styleOf(element)?.translate ?? "none").match(/-?[\d.]+(?=px)/g)?.map(Number) ?? [];
  const home = { left: now.left - (showing[0] || 0), top: now.top - (showing[1] || 0), width: now.width, height: now.height };
  const there = { ...home, left: home.left + Math.round(part.x), top: home.top - Math.round(part.y) };
  if (inside(there, ground.box)) return "";
  const backdrop = ground.backdrop && /^[a-z0-9(),.\s%-]+$/i.test(ground.backdrop) ? `; backdrop-filter: ${ground.backdrop}; -webkit-backdrop-filter: ${ground.backdrop}` : "";
  return `[${ATTRIBUTE}="${part.part}"] { background-color: ${cssOf(ground.colour)} !important${backdrop}; }\n`;
};
const PAGE_GROUND = typeof window === "undefined" ? null : { styleOf: (element) => window.getComputedStyle(element), rectOf: (element) => element.getBoundingClientRect() };

// The style sheet for what the mods' sprites say of the parts: only parts of the list a mod may change.
export const partRules = (parts = [], holds = () => false) => (Array.isArray(parts) ? parts : []).filter((part) => modMayChange(part?.part, holds)).map(ruleFor).join("");
// Whether a part (as the page has it now) holds one of the player's way out: hiding or moving it would take that too.
const holdsReserved = (id) => Boolean(elementOf(id)?.querySelector?.(RESERVED_SELECTOR));

// What the mods' sprites say of the parts now: [{ part, x, y, size, direction, shown, ghost, brightness, picture }].
export const applyParts = (parts = []) => {
  if (typeof document === "undefined") return;
  // (The page is asked whether a part holds the way out only for a part a sprite would change.)
  const allowed = (Array.isArray(parts) ? parts : []).filter((part) => modMayChange(part?.part) && !(ruleFor(part) && holdsReserved(part.part)));
  applied = new Map(allowed.map((part) => [part.part, part]));
  const before = changed;
  changed = new Set(allowed.filter((part) => ruleFor(part)).map((part) => part.part));
  // (A part a mod stops changing slides home for a moment: it is not noted meanwhile, rememberLayout.)
  const now = Date.now();
  for (const id of before) if (!changed.has(id)) released.set(id, now);
  for (const id of changed) released.delete(id);
  // (A part moved off what holds it takes that ground along: groundRule.)
  const grounds = PAGE_GROUND ? allowed.map((part) => groundRule(part, elementOf(part.part), PAGE_GROUND)).join("") : "";
  const css = partRules(allowed) + grounds;
  let style = document.getElementById(STYLE_ID);
  if (!css) {
    style?.remove();
    return;
  }
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
};

// Clicks on the parts in `ids` go to `onClick(id, { x, y })` instead of the button; never a click
// on one of the player's way out, nor one inside it, nor one at a point where one of them lies
// (a part a mod moved over it: guardReservedParts hands that click to the way out). Returns the
// function that stops it.
export const watchPartClicks = (ids, onClick) => {
  if (typeof document === "undefined") return () => {};
  const watched = new Set((Array.isArray(ids) ? ids : []).filter((id) => modMayChange(id)));
  if (!watched.size) return () => {};
  const listener = (event) => {
    if (pressing || event.target?.closest?.(RESERVED_SELECTOR)) return;
    // (What lies at the point of a click the pointer made; one by the keyboard is its target's alone, above.)
    if (madeByPointer(event) && reservedAt(event.clientX, event.clientY)) return;
    const element = event.target?.closest?.(`[${ATTRIBUTE}]`);
    const id = element?.getAttribute(ATTRIBUTE);
    if (!id || !watched.has(id)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    onClick(id, { x: event.clientX - window.innerWidth / 2, y: window.innerHeight / 2 - event.clientY });
  };
  document.addEventListener("click", listener, true);
  return () => document.removeEventListener("click", listener, true);
};

// What a mod put on the page at this element: inside its sprites' layer, or a part one of its
// sprites changed (moved, sized, re-dressed...).
const byMod = (element) => {
  if (element.closest?.(`[${MOD_LAYER_ATTRIBUTE}]`)) return true;
  for (let at = element.closest?.(`[${ATTRIBUTE}]`); at; at = at.parentElement?.closest?.(`[${ATTRIBUTE}]`)) {
    if (changed.has(at.getAttribute(ATTRIBUTE))) return true;
  }
  return false;
};
// What of the player's way out lies at a point of the page and takes clicks there (the topmost), or null.
export const reservedAt = (x, y) => {
  if (typeof document === "undefined" || typeof document.elementsFromPoint !== "function") return null;
  return document.elementsFromPoint(x, y).find((element) => element.closest?.(RESERVED_SELECTOR)) ?? null;
};
// The player's way out is never covered by a mod: a press on a mod's sprite, or on a part a mod
// moved, where one of those parts lies under it goes to that part instead. It listens on the
// window, in the capture phase, so it hears a press before any listener of the document (a
// mod's scripted buttons' among them, whatever order they were added in) can take it.
// Returns the function that stops it.
export const guardReservedParts = () => {
  if (typeof document === "undefined" || typeof window === "undefined") return () => {};
  const guard = (event) => {
    if (handedOn(event)) return;
    const target = event.target;
    if (!target?.closest || target.closest(RESERVED_SELECTOR) || !byMod(target)) return;
    // (A click by the keyboard was made on the part itself, never on what lies at the screen's corner.)
    if (!madeByPointer(event)) return;
    const under = reservedAt(event.clientX, event.clientY);
    if (!under) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click") pressAt(under, event.clientX, event.clientY);
  };
  const types = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];
  for (const type of types) window.addEventListener(type, guard, true);
  return () => {
    for (const type of types) window.removeEventListener(type, guard, true);
  };
};

// The player has opened the mod editor's sprites board on this device: from now on, while a game
// is open, the page notes where its parts stand and how they look (rememberLayout).
export const noteBoardOpened = (storage = globalThis.localStorage) => {
  try {
    if (storage?.getItem(BOARD_OPENED_KEY) !== "1") storage?.setItem(BOARD_OPENED_KEY, "1");
  } catch {
    // The board shows the look the game ships with.
  }
};
export const boardWasOpened = (storage = globalThis.localStorage) => {
  try {
    return storage?.getItem(BOARD_OPENED_KEY) === "1";
  } catch {
    return false;
  }
};
// Work for when the page is idle (requestIdleCallback, or a moment later where there is none).
// Returns the function that calls it off.
export const whenIdle = (work, most = 2000) => {
  if (typeof globalThis.requestIdleCallback === "function") {
    const handle = globalThis.requestIdleCallback(() => work(), { timeout: most });
    return () => globalThis.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(work, 50);
  return () => clearTimeout(handle);
};

// The parts on the screen now, as the editor's board shows them: kept on this
// device while a game is open, so the board is the player's own game. Called
// only on a device whose player has opened the board (boardWasOpened), while
// the page is idle; written only when something changed.
export const rememberLayout = () => {
  if (typeof document === "undefined") return;
  // Only the game as it made itself is noted: never a part a mod changes, nor one inside it (a part inside one
  // it moved is moved too), nor one still sliding back from a change. Every other part is, mods or none.
  const now = Date.now();
  for (const [id, at] of released) if (now - at >= SETTLE_MS) released.delete(id);
  const unsettled = [...changed, ...released.keys()].map((id) => `[${ATTRIBUTE}="${id}"]`).join(", ");
  const untouched = (element) => Boolean(element) && (!unsettled || !element.closest(unsettled));
  try {
    globalThis.localStorage?.removeItem(OLD_LAYOUT_KEY);
  } catch { /* nothing kept */ }
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (width < 900) return;
  const boxes = {};
  for (const element of document.querySelectorAll(`[${ATTRIBUTE}]`)) {
    const id = element.getAttribute(ATTRIBUTE);
    if (!BY_ID.has(id) || boxes[id] || !untouched(element)) continue;
    const box = element.getBoundingClientRect();
    if (onScreen(box, width, height)) boxes[id] = [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)];
  }
  if (!Object.keys(boxes).length) return;
  // And how each looks, a few at a time: the editor draws the game's parts as the game does.
  rememberLooks({ known: (id) => BY_ID.has(id), skip: (id) => !untouched(elementOf(id)) });
  try {
    const kept = localStorage.getItem(LAYOUT_KEY);
    const before = JSON.parse(kept || "null");
    const same = before && before.width === width && before.height === height;
    const text = JSON.stringify({ width, height, boxes: { ...(same ? before.boxes : {}), ...boxes } });
    if (text !== kept) localStorage.setItem(LAYOUT_KEY, text);
  } catch {
    // The board shows the game's usual layout instead.
  }
};

// The window's size where there is one (the editor runs in the game's window), or null.
const currentScreen = () => {
  const width = Number(globalThis.window?.innerWidth);
  const height = Number(globalThis.window?.innerHeight);
  return width >= 320 && height >= 240 ? { width: Math.round(width), height: Math.round(height) } : null;
};

// The board's parts: [{ id, name, group, box: [left, top, width, height], look }] on a board of
// { width, height }. Each part is where, and as, this device's game last showed it; one this
// device has not seen is as the look the game ships with (`shipped`: readShippedLooks) shows it;
// one in neither keeps its usual place and has no look.
export const boardLayout = (shipped = null, screen = currentScreen()) => {
  let seen = null;
  try {
    seen = JSON.parse(globalThis.localStorage?.getItem(LAYOUT_KEY) || "null");
  } catch {
    seen = null;
  }
  const real = seen && Number(seen.width) >= 900 && Number(seen.height) >= 500 && seen.boxes && typeof seen.boxes === "object";
  // The player's own screen: the editor is in the window the game is played in, so the stage is that window's
  // size, and a part moved so many pixels on the stage is moved as far, and as far from the edges, in a game.
  const width = screen?.width ?? (real ? Number(seen.width) : shipped?.width ?? 1280);
  const height = screen?.height ?? (real ? Number(seen.height) : shipped?.height ?? 720);
  const own = real ? storedLooks() : null;
  const ownLooks = own && own.width === Number(seen.width) && own.height === Number(seen.height) ? own.looks : {};
  // A place noted on another size of screen, measured from the nearest corner of this one.
  const carried = ([left, top, w, h], fromWidth, fromHeight) => [left + w / 2 > fromWidth / 2 ? width - (fromWidth - left) : left, top + h / 2 > fromHeight / 2 ? height - (fromHeight - top) : top, w, h];
  return {
    width,
    height,
    measured: Boolean(real),
    parts: UI_PARTS.map((part) => {
      const box = real && Array.isArray(seen.boxes[part.id]) && seen.boxes[part.id].length === 4 ? seen.boxes[part.id].map(Number) : null;
      if (box) return { ...part, box: carried(box, Number(seen.width), Number(seen.height)), seen: true, look: ownLooks[part.id] ?? null };
      const usual = shipped?.boxes?.[part.id];
      const look = shipped?.looks?.[part.id] ?? null;
      if (usual) return { ...part, box: carried(usual, shipped.width, shipped.height), seen: true, look };
      return { ...part, box: carried(part.box, 1280, 720), seen: false, look: null };
    }),
  };
};
