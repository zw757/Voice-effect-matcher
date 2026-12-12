import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SOUNDS } from "../sounds.mjs";
import { createLocalMatcher } from "../match-rules.mjs";

if (process.platform !== "darwin") throw new Error("The desktop pet requires macOS.");
const root = fileURLToPath(new URL("../", import.meta.url));
const bundle = root + "build/VoiceMatch Pet.app";
const contents = bundle + "/Contents";
mkdirSync(contents + "/MacOS", { recursive: true });
mkdirSync(contents + "/Resources", { recursive: true });
copyFileSync(root + "desktop/Info.plist", contents + "/Info.plist");

copyFileSync(root + "desktop/Resources/headphone-fish.png", contents + "/Resources/headphone-fish.png");

// JavaScriptCore runs the same sound catalog and local rules as the web app.
writeFileSync(contents + "/Resources/matcher.js", `
const sounds = ${JSON.stringify(SOUNDS)};
const history = [], counts = new Map(), context = [];
const matcher = (${createLocalMatcher.toString()})(sounds, history, counts);
function matchPhrase(text) {
  const { matched } = matcher.direct(text) || matcher.finish(matcher.localMatch(text, context), text);
  history.unshift({ sound: matched });
  if (history.length > 12) history.pop();
  counts.set(matched.slug, (counts.get(matched.slug) || 0) + 1);
  context.push(text);
  if (context.length > 4) context.shift();
  return { name: matched.name, file: matched.file };
}
`);
execFileSync("xcrun", ["swiftc", "-swift-version", "5", "-O", "-module-cache-path", root + "build/ModuleCache",
  root + "desktop/main.swift", root + "desktop/PetView.swift", root + "desktop/BilingualSpeech.swift", "-o", contents + "/MacOS/VoiceMatchPet"], { stdio: "inherit" });
execFileSync("codesign", ["--force", "--sign", "-", bundle], { stdio: "inherit" });
console.log(bundle);
if (process.argv.includes("--open")) {
  const opener = spawn("open", [bundle], { stdio: "inherit" });
  opener.on("exit", code => { process.exitCode = code ?? 1; });
}
