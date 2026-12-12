import { createHash } from "node:crypto";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { speechAssets } from "./speech-assets.mjs";

await mkdir("dist/speech", { recursive: true });
for (const file of ["index.html", "sounds.mjs", "match-rules.mjs", "speech-processor.js", "speech-licenses.txt"]) {
  await copyFile(file, "dist/" + file);
}
await Promise.all(speechAssets.map(async asset => {
  const response = await fetch(asset.source, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`Download of ${asset.path} returned HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256) {
    throw new Error(`Checksum mismatch for ${asset.path}`);
  }
  await writeFile("dist" + asset.path, bytes);
}));
