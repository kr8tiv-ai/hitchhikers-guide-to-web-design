/** Put the git package.json back after npm pack, and drop the copied LICENSE and README. */
import { removePackDocs } from "./pack-docs.mjs";
import { restorePackManifest } from "./pack-manifest.mjs";

await restorePackManifest();
removePackDocs();
