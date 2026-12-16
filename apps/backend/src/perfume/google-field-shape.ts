/** ROUND 162.3 / 179.5: the two Google fields are not in the company details form — each has its own shape check. One copy, used by
 *  the engine's fill-blank (research-engine.service.ts) and the owner's apply (research-ledger.service.ts decideQueueCandidate). */
export const GOOGLE_FIELD_SHAPE: Partial<Record<string, RegExp>> = {
  google_place_id: /^[A-Za-z0-9_-]{10,300}$/,
  maps_uri: /^https:\/\/(maps\.google\.com|www\.google\.com\/maps|maps\.app\.goo\.gl)\S{0,500}$/,
};
