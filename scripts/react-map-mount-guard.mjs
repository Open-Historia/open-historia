// Temporary compatibility fix for @vis.gl/react-maplibre 8.1.3.
// React can detach the container ref during a commit before passive effect
// cleanup sets isMounted=false. The asynchronous Map initializer must check
// BOTH, before constructing or reusing a MapLibre instance.
// Apply at bundle time, not by modifying installed dependencies.
import fs from "node:fs/promises";
import path from "node:path";

const componentPath = /[\\/]@vis\.gl[\\/]react-maplibre[\\/]dist[\\/]components[\\/]map\.js$/;
export const isReactMapMountComponent = id => componentPath.test(id);
export function guardReactMapMount(source) {
  const before = "if (!isMounted) {";
  const after = "if (!isMounted || !containerRef.current) {";
  if (source.includes(after)) return source;
  if (source.split(before).length !== 2 ||
      !source.includes("new Maplibre(mapboxgl.Map, props, containerRef.current)") ||
      !source.includes("Promise.resolve(mapLib || import('maplibre-gl'))")) {
    throw new Error("OpenHistoria: react-maplibre initializer changed; review the temporary mount guard.");
  }
  return source.replace(before, after);
}

export const reactMapMountGuard = () => ({
  name: "oh-react-map-mount-guard",
  enforce: "pre",
  transform(source, id) {
    if (!isReactMapMountComponent(id)) return null;
    return { code: guardReactMapMount(source), map: null };
  },
});

// Vite's development prebundler uses esbuild, not Rollup transforms.
export const reactMapMountGuardOptimizer = () => ({
  name: "oh-react-map-mount-guard",
  setup(build) {
    build.onLoad({filter: componentPath}, async ({path: file}) => ({
      contents: guardReactMapMount(await fs.readFile(file,"utf8")),
      loader: "js",
      resolveDir: path.dirname(file),
    }));
  },
});
