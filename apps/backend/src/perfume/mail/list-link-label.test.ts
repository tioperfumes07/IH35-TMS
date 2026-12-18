import { describe, expect, it } from "vitest";
import { downloadLinksOf, linkLabelsOf } from "./links.js";

// L.170 — Paris Fragrance, Inc. (support-paris-fr.com@shared1.ccsend.com, tio-perfumes@hotmail.com) sent five
// "New Arrivals: Updated Complete Product List" mails 12-04..12-17; none reached the desk because its link names no file type.
const PARIS = `<p>Hello</p><a href="https://r20.rs6.net/tn.jsp?f=001abc">Updated Complete Product List</a>
  <a href="https://r20.rs6.net/tn.jsp?f=001def">Unsubscribe</a><a href="https://paris-fr.com">Visit our site</a>`;

describe("L.170 a list link that names no file type is still tried", () => {
  it("takes 'Updated Complete Product List' as the list link and leaves the others", () => {
    const l = downloadLinksOf(PARIS);
    expect(l.map((x) => x.label)).toEqual(["Updated Complete Product List"]);
  });
  it("lists a mail's link words so a vendor mail with no list link is shown, not skipped", () => {
    expect(linkLabelsOf(PARIS)).toEqual(["Updated Complete Product List", "Unsubscribe", "Visit our site"]);
  });
  it("still ignores links that are not lists", () => {
    expect(downloadLinksOf(`<a href="https://x.com/a">Shop now</a><a href="https://x.com/b">Our products</a>`)).toEqual([]);
  });
});

describe("L.170b download links that name the offer, not a file", () => {
  it("tries Universal's, Gift Express's and Premier's list links", () => {
    const html = `<a href="https://a.es/x">Online Version</a><a href="https://a.es/o">PULSE para descargar oferta / CLICK download offer</a>
      <a href="https://g.com/d">CLICK TO DOWNLOAD</a><a href="https://p.com/l">PREMIER LIST</a><a href="https://p.com/u">Unsubscribe</a>`;
    expect(downloadLinksOf(html).map((l) => l.label)).toEqual(["PULSE para descargar oferta / CLICK download offer", "CLICK TO DOWNLOAD", "PREMIER LIST"]);
  });
});
