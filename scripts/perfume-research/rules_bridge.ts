/**
 * CONTACT MATCH ENGINE — bridge from the Python runners to the ONE set of rules
 * (apps/backend/src/perfume/contact-match.rules.ts). The runners never re-implement a rule in Python: they send a
 * batch of calls on stdin and read the answers on stdout, so a rule changed in the module changes the engine too.
 *
 *   echo '[{"fn":"placeOfPhone","args":["305-555-0100"]}]' | tsx scripts/perfume-research/rules_bridge.ts
 */
import { readFileSync } from "node:fs";
import * as rules from "../../apps/backend/src/perfume/contact-match.rules.js";

type Op = { fn: string; args: unknown[] };
const ALLOWED = new Set([
  "placeOfPhone", "placeOfRecord", "placeOfLocation", "placesAgree", "isProviderDomain", "isProviderName", "isCommonWordName", "scoreCandidate",
  "personBelongs", "proposeSplit", "valueInEvidence", "pendingMethods", "researchStatus", "nextSourcesAfter", "jobKey", "spendGuard", "mailboxOf",
  "classifyBusiness", "nameKey", "hostOf", "domainOfEmail",
]);

const ops = JSON.parse(readFileSync(0, "utf8")) as Op[];
const out = ops.map(({ fn, args }) => {
  if (!ALLOWED.has(fn)) throw new Error(`rules_bridge: "${fn}" is not a bridged rule`);
  return (rules as unknown as Record<string, (...a: unknown[]) => unknown>)[fn]!(...args) ?? null;
});
process.stdout.write(JSON.stringify(out));
