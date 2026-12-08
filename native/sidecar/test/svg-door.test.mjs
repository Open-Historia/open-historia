// Run: node --test native/sidecar/test/svg-door.test.mjs
//
// Round two of the flag review (2026-12-07), I1 on the app: ThorVG draws whatever SVG it is
// handed, and several scripts handed it a flag's SVG as it came (the Workshop's flag textures,
// the political kit, the advisor's pictures, an institution's emblem, the war map's flags). Every
// SVG the app did not write itself now goes through one door, ImageLoader.clean_svg
// (scripts/ui/image_loader.gd), which is the flag creator's cleaner. This fails for a script
// that hands ThorVG an SVG any other way.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const scripts = path.resolve(here, "..", "..", "godot", "scripts");

const files = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files(full, out);
    else if (entry.name.endsWith(".gd")) out.push(full);
  }
  return out;
};

// A call that draws an SVG without the door, and why it may: the line as it stands.
const ALLOWED = {
  // The app's own drawings, written by its own code (SvgKit, the release scene's art).
  "shell/release_scene.gd": ["if image.load_svg_from_string(str(job[1]), float(job[2])) == OK:"],
  "shell/vault_door.gd": [
    "if vector.load_svg_from_string(SvgKit.face(width, height, disc_uri), density) == OK:",
    "if wheel.load_svg_from_string(SvgKit.wheel(side, wheel_disc, logo_uri), density) == OK:",
    "if shadow.load_svg_from_string(SvgKit.wheel_shadow(side), density) == OK:",
  ],
  // A map picture the player chose from their own files (a basemap, a reference image): megabytes
  // of drawing, which the flag policy's size is not made for. Not a flag, and not from a player.
  "map/maps_browser.gd": ['var loaded := image.load_svg_from_buffer(FileAccess.get_file_as_bytes(file)) if ext == "svg" else image.load(file)'],
  "ui/map_cards.gd": ["loaded = image.load_svg_from_buffer(bytes)"],
};
// What the door hands out, by the names the scripts give it.
const CLEANED = /load_svg_from_(?:buffer|string)\((?:svg|vector)\b/;

test("every SVG the app did not write itself is cleaned before ThorVG draws it", () => {
  const found = [];
  const seen = new Map();
  for (const file of files(scripts)) {
    const name = path.relative(scripts, file).split(path.sep).join("/");
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      const text = line.trim();
      if (text.startsWith("#") || !/load_svg_from_(?:buffer|string)\(/.test(text)) return;
      if (CLEANED.test(text)) {
        // The name must be what the door made, at most a dozen lines above.
        const above = lines.slice(Math.max(0, index - 12), index + 1).join("\n");
        if (/ImageLoader\.clean_svg(?:_bytes)?\(|ClassDB\.class_call_static\(&"FlagCraft", &"sanitize_svg"/.test(above)) return;
      }
      const allowed = ALLOWED[name] || [];
      const used = seen.get(name) || [];
      const at = allowed.findIndex((entry, i) => entry === text && !used.includes(i));
      if (at === -1) found.push(`native/godot/scripts/${name}:${index + 1}: ${text}`);
      else seen.set(name, [...used, at]);
    });
  }
  assert.deepEqual(found, [], `an SVG is drawn without ImageLoader.clean_svg:\n${found.join("\n")}`);
  for (const [name, allowed] of Object.entries(ALLOWED)) assert.equal((seen.get(name) || []).length, allowed.length, `${name}: a line listed here is gone; take it off the list`);
});

test("the door is the flag creator's cleaner", () => {
  const loader = fs.readFileSync(path.join(scripts, "ui", "image_loader.gd"), "utf8");
  assert.match(loader, /static func clean_svg\(svg: String\) -> String:\r?\n\tif svg\.is_empty\(\) or not ClassDB\.class_exists\(&"FlagCraft"\):\r?\n\t\treturn ""\r?\n\treturn str\(ClassDB\.class_call_static\(&"FlagCraft", &"sanitize_svg", svg\)\)/);
  assert.match(loader, /static func clean_svg_bytes\(body: PackedByteArray\) -> PackedByteArray:\r?\n\treturn clean_svg\(body\.get_string_from_utf8\(\)\)\.to_utf8_buffer\(\)/);
});
