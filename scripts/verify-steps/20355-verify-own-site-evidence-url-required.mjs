export default { name: "verify:own-site-evidence-url-required", run(ctx) {
  // ROUND 178.2 (CC-2): every own-site candidate (phone, address, country, legal name, person) carries an evidence_url on its
  // company's own website host, and evidence_text; the case table must fail on a missing URL and on a foreign host.
  ctx.run("node", ["scripts/verify-own-site-evidence-url-required.mjs", "--selftest"]);
  ctx.run("node", ["scripts/verify-own-site-evidence-url-required.mjs"]);
} };
