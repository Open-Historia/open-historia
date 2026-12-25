# Paced world updates and reliable diplomacy

## Real-time world

Open Timeline and select Start real time to advance one game day automatically every two, five or ten minutes

This is paced use of the existing turn engine: each completed update commits the same events, world changes and restore point as a manual one-day skip
The timer makes no model calls between updates
It does not simulate or spend requests for every wall-clock second

The interval starts after the previous update completes
The clock waits while the app is hidden, the main menu is open, a turn is running or another AI request is active
Returning to the app starts a fresh interval, without a backlog of missed updates
An error, held turn, pending interactive decision or provider-mode notice stops automatic updates
Manual skips, undo, changing campaigns and Cancel all AI requests also stop the clock
Pause real time lets an update already in progress finish; the ordinary Cancel button can cancel that update

Real time starts paused for every campaign session and is never enabled by loading a save
It keeps the normal turn budget and provider settings, including any lookups or retries allowed there
Longer intervals mean fewer automatic turns, but they are not a token or currency cap
Chat, translation and other background features retain their own settings

## Model compatibility

Some Chat Completions models require reasoning and reject the combination of reasoning with function tools
After that explicit error, the request keeps its model and reasoning settings and falls back through the existing JSON output modes
Previous lookup results remain available as text

An explicitly rejected reasoning effort can be corrected once using the values advertised by the provider
This is local to that request and does not change saved preferences
Model aliases are supported without guessing capabilities from their names

## Conversation lifetime and evidence

Submitted chat requests belong to their campaign and thread
Closing the panel keeps the reply running, reopening remembers that it is pending, and a hidden panel does not mark new replies as read
Campaign guards protect late replies and peace agreements across asynchronous reads and writes

Historical diplomatic excerpts keep whole recent messages, the latest question and saved memory
Error rows are excluded and omitted history is labelled; the saved transcript is unchanged
An individually oversized current message remains intact for the existing context preflight to handle
Compact war briefings retain factual lines instead of dropping a country's entire situation when detail exceeds the available room

Current recorded control, losses, supplies, commitments and weariness take priority over old rhetoric
The negotiation prompt allows concessions and ceasefires without turning threats into automatic capitulation
Ordinary fictional game orders are interpreted at the level of game consequences

## Checks

The regression suites cover provider compatibility with mocked responses, pending chat ownership, concurrent transcript updates, campaign switches, late peace writes, compact war evidence and timer lifecycle
No paid model call is required to run them
Live-model quality and token savings still need evaluation with representative campaigns and the player's chosen provider
