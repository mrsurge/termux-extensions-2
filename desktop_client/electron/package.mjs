import { chmod, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { packager } from "@electron/packager";

const root = dirname(fileURLToPath(import.meta.url));
const { arch, platform } = process;
if (platform !== "linux" || (arch !== "x64" && arch !== "arm64")) {
  throw new Error(`TE2 desktop packaging requires Linux x64 or ARM64; got ${platform}/${arch}`);
}
if (!(await stat(join(root, "editor-assets.zip"))).isFile() ||
    !(await readFile(join(root, "editor-assets.version"), "utf8")).trim()) {
  throw new Error("Package requires editor-assets.zip and editor-assets.version at the app root");
}
const outputPaths = await packager({
  dir: root,
  name: "TE2Desktop",
  executableName: "TE2Desktop-bin",
  platform: "linux",
  arch,
  out: join(root, "build"),
  overwrite: true,
  prune: true,
  ignore: [/^\/build(?:\/|$)/, /^\/src(?:\/|$)/],
});

for (const outputPath of outputPaths) {
  const launcher = join(outputPath, "TE2Desktop");
  await writeFile(
    launcher,
    '#!/bin/sh\nHERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$HERE/TE2Desktop-bin" --no-sandbox "$@"\n',
    "utf8",
  );
  await chmod(launcher, 0o755);
  console.log(`Wrote launchable app to: ${outputPath}`);
}
