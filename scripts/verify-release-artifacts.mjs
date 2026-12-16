import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyWindowsReleaseArtifacts } from "../electron/releaseArtifacts.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const packageJson = JSON.parse(
  await fs.readFile(path.join(root, "package.json"), "utf8"),
);
const result = await verifyWindowsReleaseArtifacts({
  outputDirectory: path.join(root, "release-client"),
  version: packageJson.version,
});
console.log(
  JSON.stringify(
    {
      version: result.version,
      artifacts: result.files.map((file) => ({
        path: file.relativePath,
        size: file.size,
      })),
    },
    null,
    2,
  ),
);
