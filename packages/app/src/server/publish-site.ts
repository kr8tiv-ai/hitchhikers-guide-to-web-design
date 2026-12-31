/** Local export only. A saved host preference is never permission to upload. */
import { pathToFileURL } from "node:url";
import { packagedModule, resolveSiteOutputDir } from "@hitchhiker/engine";

export async function downloadBuiltSite(projectDir: string): Promise<Buffer> {
  const file = packagedModule("deploy", "src/preview.ts");
  const { previewZipBytes } = await import(pathToFileURL(file).href) as {
    previewZipBytes(request: { projectDir: string; outputDir: string }): Promise<Buffer>;
  };
  return previewZipBytes({ projectDir, outputDir: resolveSiteOutputDir(projectDir).rel });
}
