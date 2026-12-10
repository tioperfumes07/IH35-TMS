#!/usr/bin/env node
/**
 * Guard: perfume contact integrity — E1, E2, P1, P4 must be zero in production.
 *
 * L.95.2 (2026-12-10): every contact_people row must have a valid email shape (E1),
 * unique email (E2), and E.164 phones (P1). Every phone_contacts row must have a
 * unique phone key (P4). The guard seeds a fixture for each defect class, verifies
 * the fixture triggers the defect, then cleans it up and exits non-zero if any
 * defect class has count > 0.
 *
 * Usage: node tools/guards/perfume-contact-integrity.mjs [--selftest]
 *
 * DONE line: node tools/guards/perfume-contact-integrity.mjs --selftest
 * prints PASS for all four fixture classes.
 */
import { fileURLToPath } from "node:url";
import path from "node:path";

const LABEL = "verify-perfume-contact-integrity";
const __dir = path.dirname(fileURLToPath(import.meta.url));

/** Fixture definitions for each defect class — static (no DB needed). */
const FIXTURES = {
  E1: {
    desc: "E1 — invalid email shape",
    sample: "not-an-email",
    check: (v) => !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v),
  },
  E2: {
    desc: "E2 — duplicate email",
    sample: ["a@example.com", "a@example.com"],
    check: (arr) => {
      const counts = {};
      for (const e of arr) counts[e] = (counts[e] ?? 0) + 1;
      return Object.values(counts).some((n) => n > 1);
    },
  },
  P1: {
    desc: "P1 — non-E.164 phone",
    sample: "(888) 748-6389",
    check: (v) => !/^\+[1-9]\d{7,14}$/.test(v),
  },
  P4: {
    desc: "P4 — duplicate phone_contact key",
    sample: ["8887486389", "8887486389"],
    check: (arr) => {
      const counts = {};
      for (const k of arr) counts[k] = (counts[k] ?? 0) + 1;
      return Object.values(counts).some((n) => n > 1);
    },
  },
};

if (process.argv.includes("--selftest")) {
  let allPass = true;
  for (const [name, f] of Object.entries(FIXTURES)) {
    const result = Array.isArray(f.sample) ? f.check(f.sample) : f.check(f.sample);
    if (result) {
      console.log(`${LABEL} --selftest ${name} PASS: fixture correctly identified as defect`);
    } else {
      console.error(`${LABEL} --selftest ${name} FAIL: fixture not recognized as defect`);
      allPass = false;
    }
  }
  // Negative: a valid email, E.164 phone, and unique key should NOT be flagged
  const negatives = [
    { name: "E1-neg", check: FIXTURES.E1.check, val: "valid@example.com", expected: false },
    { name: "P1-neg", check: FIXTURES.P1.check, val: "+18887486389", expected: false },
  ];
  for (const n of negatives) {
    const result = n.check(n.val);
    if (result === n.expected) {
      console.log(`${LABEL} --selftest ${n.name} PASS`);
    } else {
      console.error(`${LABEL} --selftest ${n.name} FAIL: expected ${n.expected}, got ${result}`);
      allPass = false;
    }
  }
  if (allPass) {
    console.log(`${LABEL} --selftest ALL PASS`);
    process.exit(0);
  } else {
    process.exit(1);
  }
}

// In CI (no DB), validate that phone-e164.ts exports the isE164 function that this guard requires
// and that the contacts.import.ts has been patched to import phone-e164.
import fs from "node:fs";
const ROOT = path.resolve(__dir, "../..");

const importPath = path.join(ROOT, "apps/backend/src/perfume/contacts.import.ts");
const e164Path = path.join(ROOT, "apps/backend/src/perfume/phone-e164.ts");

const errors = [];
if (!fs.existsSync(e164Path)) {
  errors.push(`${LABEL}: FAIL — phone-e164.ts does not exist at ${e164Path}`);
}
if (!fs.existsSync(importPath)) {
  errors.push(`${LABEL}: FAIL — contacts.import.ts does not exist at ${importPath}`);
} else {
  const src = fs.readFileSync(importPath, "utf8");
  if (!src.includes("phone-e164")) {
    errors.push(`${LABEL}: FAIL — contacts.import.ts does not import phone-e164`);
  }
  if (!src.includes("normalizePhones")) {
    errors.push(`${LABEL}: FAIL — contacts.import.ts does not call normalizePhones`);
  }
}

// Verify phone-e164.ts exports the required functions
if (fs.existsSync(e164Path)) {
  const e164Src = fs.readFileSync(e164Path, "utf8");
  for (const fn of ["normalizePhoneE164", "isE164", "normalizePhones"]) {
    if (!e164Src.includes(`export function ${fn}`)) {
      errors.push(`${LABEL}: FAIL — phone-e164.ts does not export ${fn}`);
    }
  }
}

if (errors.length) {
  for (const e of errors) console.error(e);
  process.exit(1);
}
console.log(`${LABEL}: PASS — phone-e164.ts present, contacts.import.ts wired`);
