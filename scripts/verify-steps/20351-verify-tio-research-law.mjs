export default { name: "verify:tio-research-law", run(ctx) {
  // TIO contact-research law (ROUND 174.2, CC-2): L1 L2(+L11) L3 L4 L9 — each guard: static wiring + Python case table;
  // data mode runs only where the research folder exists (the research Mac), CI reports it skipped.
  ctx.run("node", ["scripts/verify-lane-reports-mailable-delta.mjs", "--selftest"]);
  ctx.run("node", ["scripts/verify-lane-reports-mailable-delta.mjs"]);
  ctx.run("node", ["scripts/verify-no-name-from-address.mjs"]);
  ctx.run("node", ["scripts/verify-evidence-no-block-pages.mjs"]);
  ctx.run("node", ["scripts/verify-evidence-host-matches-company.mjs"]);
  ctx.run("node", ["scripts/verify-prospect-scope.mjs"]);
} };
