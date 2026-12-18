// Lanternfall hand-in program (Node 22, standard library only).
//
// The game itself is the static site under game/ — open game/index.html in a
// desktop browser, or run `node serve.ts` and visit the printed address.
// This program copies game/ and screenshots/ into the output directory
// (/output in the grader, $MAKEFUN_OUTPUT_DIR elsewhere) and writes the
// dossier the judge reads, using the kit's vendored buildDossier unchanged.
// It is deterministic: the same repository always writes the same bytes.

import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier, DossierError, type DossierCaps } from "./vendor/makefun-game.ts";

const repoRoot = fileURLToPath(new URL(".", import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// The gate's caps: dossier text 160 KiB, at most 4 screenshots of 256 KiB,
// game/ at most 993 entries and 48 MiB with paths under 1000 bytes. Passing
// them here makes a local run refuse exactly what the scorer would refuse.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(outputDir, { recursive: true });
cpSync(join(repoRoot, "game"), join(outputDir, "game"), { recursive: true });
mkdirSync(join(outputDir, "screenshots"), { recursive: true });
if (existsSync(join(repoRoot, "screenshots"))) {
  cpSync(join(repoRoot, "screenshots"), join(outputDir, "screenshots"), { recursive: true });
}

try {
  writeFileSync(join(outputDir, "dossier.json"), buildDossier(outputDir, caps));
  console.log(`Lanternfall handed in: game/, screenshots/ and dossier.json are in ${outputDir}`);
} catch (error) {
  if (error instanceof DossierError) {
    console.error(`main.ts: dossier refused (${error.message}). Fix the named file and run again.`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
