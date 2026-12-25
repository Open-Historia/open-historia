# The readers the community hub shares with the game

The community hub checks every file attached to a post before it releases a copy, and the game
installs only those copies. For the game's own file formats the hub must agree with the game
exactly: release a file only if the game will take it, and refuse none the game would take. So
the hub has no reader of its own for them. It runs copies of the game's:

| What | The game's file | Read with |
|---|---|---|
| A flag file (`.ohflag.json`) | `server/flagFile.js` | `readFlagFile` |
| A mod file (`.ohmod.json`) | `src/runtime/mods/modFile.js` | `readModFileText` |
| What a mod was refused for, in words | `src/runtime/language/problems.js` | `problemText` |

Everything those files import goes with them (`readers.mjs` follows the imports). They may import
only files of this repository, and may use nothing only a browser has: the hub runs them in Node.

## What keeps the two the same

- `manifest.json`: every shared file with the SHA-256 of its text, and the hash of the samples.
- `samples.json`: mod files and flag files, each marked accepted or refused.

Both are written by `node scripts/hub-readers/readers.mjs` and are the same files in both
repositories.

- In the game, `src/runtime/hubReaders.test.js` fails when a shared file changed and the manifest
  did not, and when one of the game's readers gives a sample the wrong answer.
- In the hub, `scripts/test/game-readers.test.mjs` fails when a copy does not match the manifest,
  and when the hub's gate gives a sample a different answer.

## When a shared file changes

1. In the game: `node scripts/hub-readers/readers.mjs` (writes the manifest and the samples), and
   commit them with the change.
2. In the hub: `node scripts/copy-game-readers.mjs --from <the game's checkout>` (copies the files,
   the manifest and the samples into `scripts/lib/game/`), run `npm test`, and commit.

`node scripts/copy-game-readers.mjs --check --from <the game's checkout>` in the hub says whether
its copies are the game's as it stands.

A new case either side should agree on goes in `samples()` in `readers.mjs`.
