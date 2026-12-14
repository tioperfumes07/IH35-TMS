#!/usr/bin/env node
/**
 * Make the research engine's password ON THIS HOST (ROUND 152.3). Run once on the machine that runs the nightly job:
 *     node scripts/perfume-research/engine-credential.mjs
 * It makes a random password, stores it in the macOS login keychain (service "ih35-perfume-research-engine"), and prints ONLY
 * its argon2id hash. The password is never printed, never written to a file, and never leaves this host except when the engine
 * logs in over HTTPS. The hash is what the owner stores: POST /api/v1/perfume/research/engine/credential {"password_hash": "…"}
 * from the owner's signed-in tab. Running this again makes a NEW password; the old one stops working once the new hash is stored.
 * --hash-only <env var name> hashes a password already in that environment variable (a host without a keychain).
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVICE = "ih35-perfume-research-engine";
const ACCOUNT = "research-engine";
const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../apps/backend/package.json"));
const { Argon2id } = require("oslo/password");

const i = process.argv.indexOf("--hash-only");
let password;
if (i > 0) {
  password = process.env[process.argv[i + 1] ?? ""] ?? "";
  if (!password) { console.error("--hash-only needs the name of an environment variable that holds the password"); process.exit(2); }
} else {
  password = randomBytes(36).toString("base64url");
  // -U replaces an older item. The value is handed to the keychain tool directly; nothing is echoed.
  execFileSync("security", ["add-generic-password", "-U", "-s", SERVICE, "-a", ACCOUNT, "-w", password], { stdio: ["ignore", "ignore", "inherit"] });
}
const hash = await new Argon2id().hash(password);
console.log(JSON.stringify({ password_hash: hash }));
