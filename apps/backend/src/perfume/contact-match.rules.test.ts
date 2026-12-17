/**
 * CONTACT MATCH ENGINE — PR-B rules (ROUND 133.2). One named test per real case from the owner's review of
 * 2026-12-13, then one per scenario of design section 11 (1-24). Pure rules, no database.
 * Phone numbers below are 555-01xx placeholders in the real area codes; names are the real cases.
 * scripts/verify-contact-match-rules.mjs fails if any of these names is removed.
 */
import { describe, expect, it } from "vitest";
import { linkCardByName, linkCardsByName, isMailboxName, nameQuestion, personQuestion, titleQuestion, sameFieldValue,
  CONTACT_PAGE_WORDS, METHODS, SOURCE_WEIGHT, THRESHOLD, adjustSourceWeight, assignPhoneCard, attachToLocation, classifyBusiness, isCommonWordName,
  isProviderDomain, isProviderName, isWeakName, jobKey, linkTypoEmail, mailboxOf, nextSourcesAfter, normalizePhone, pageState, pendingMethods, personBelongs,
  MANY_COMPANIES_DOMAINS, placeOfPhone, placeOfRecord, proposeSplit, rankSources, relateRecords, rescoreAll, researchStatus, scoreCandidate, spendGuard, undoWrite, valueInEvidence,
  type Attempt, type Candidate, type CompanyInput, type CompanyRecord,
} from "./contact-match.rules.js";

const avado: CompanyRecord = { name: "Avado", country: null, phones: ["305-555-0110"] };
const avadoLinkedIn: Candidate = { kind: "person_name", value: "Maria Lopez", sourceType: "linkedin", sourceUrl: "https://www.linkedin.com/in/maria-lopez", linkedin: { headline: "Sales Director at Avado", role: "Sales Director" }, place: { city: "Miami" } };
const alexElPaso: CompanyRecord = { name: "Alex Perfumes", city: "El Paso", state: "TX" };
const alexItaly: Candidate = { kind: "phone", value: "+39 02 5550 1234", sourceType: "own_site", sourceUrl: "https://alexperfumes.it/contatti", pageName: "Alex Perfumes srl", place: { country: "Italy" } };
const dutyFree: CompanyRecord = { name: "Duty Free Group" };
const vidaDutyFree: Candidate = { kind: "phone", value: "305-555-0177", sourceType: "own_site", sourceUrl: "https://vidadutyfreegroup.com/contact", pageName: "Vida Duty Free Group" };
const bellsouth: CompanyRecord = { name: "Bellsouth", emails: ["a1@bellsouth.net", "b2@bellsouth.net", "c3@bellsouth.net", "d4@bellsouth.net", "e5@bellsouth.net", "f6@bellsouth.net", "g7@bellsouth.net", "h8@bellsouth.net"] };
const ileDeBeaute: CompanyRecord = { name: "Île de Beauté", emails: ["info@iledebeaute.net", "zakaz@iledebeaute.ru"], phones: ["+378 0549 555001", "+7 495 555 01 02"] };
const perfumeHut: CompanyRecord = { name: "Perfume Hut", city: "New York", state: "NY", emails: ["perfumehut12@gmail.com"] };
const sanduskyMall: Candidate = {
  kind: "address", value: "4314 Milan Rd", sourceType: "tenant_page", sourceUrl: "https://sanduskymall.com/stores/perfume-hut", pageEmails: ["perfumehut12@gmail.com"],
  pageName: "Perfume Hut", place: { city: "Sandusky", state: "OH" }, onFile: { value: "1 Broadway", sourceType: "import" },
};
const nandansons: CompanyInput = { id: "nandansons", name: "Nandansons", state: "NJ", phones: ["908-555-0101"] };
const pricePoint: CompanyInput = { id: "price-point", name: "Price Point", state: "FL", phones: ["305-555-0190"] };
const katie = {
  name: "Katie Forget",
  emails: [{ email: "katie@firstperfumes.com", lastSeen: "2017-05-02" }, { email: "kforget@secondbeauty.com", lastSeen: "2019-11-20" }, { email: "katie.forget@thirdfragrance.com", lastSeen: "2025-03-14" }],
};
const katieCompanies: CompanyInput[] = [
  { id: "first", name: "First Perfumes", domains: ["firstperfumes.com"] }, { id: "second", name: "Second Beauty", domains: ["secondbeauty.com"] }, { id: "third", name: "Third Fragrance", domains: ["thirdfragrance.com"] },
];
const harish = { name: "Harish", emails: ["harish@rstrading.com", "harish@libertyperfumes.com"] };
const harishCompanies: CompanyInput[] = [{ id: "rs-trading", name: "RS Trading", domains: ["rstrading.com"] }, { id: "liberty", name: "Liberty", domains: ["libertyperfumes.com"] }];
const allDone: Attempt[] = METHODS.map((method) => ({ method, outcome: "done", resultCount: 0 }));

describe("contact match rules — real cases (owner review 2026-12-13)", () => {
  it("Sunny Malhotra gmail → Perfume Perfect", () => {
    const r = personBelongs(
      { name: "Sunny Malhotra", emails: ["sunny.malhotra@gmail.com"], phones: ["305-555-0142"] },
      [{ id: "perfume-perfect", name: "Perfume Perfect", domains: ["perfumeperfect.com"], contacts: [{ name: "Sunny Malhotra", phones: ["(305) 555-0142"] }] }, { id: "sunny-malhotra", name: "Sunny Malhotra", personNamed: true }],
    );
    expect(r.links).toEqual([expect.objectContaining({ companyId: "perfume-perfect", via: "shared phone", status: "current" })]);
    expect(r.mergeAway).toEqual(["sunny-malhotra"]);
  });

  it("Ankur card NJ numbers → Nandansons not Price Point", () => {
    const r = assignPhoneCard(["908-555-0101", "732-555-0102", "305-555-0103"], [nandansons, pricePoint]);
    expect(r.companyId).toBe("nandansons");
    expect(r.flagged).toEqual(["305-555-0103"]);
  });

  it("Avado blank country + 305 + LinkedIn Miami → apply", () => {
    expect(placeOfRecord(avado)).toEqual({ country: "US", region: "FL", from: "phone" });
    expect(scoreCandidate(avado, avadoLinkedIn)).toMatchObject({ decision: "apply", score: 80 });
  });

  it("Île de Beauté .net San Marino vs .ru Russia → split", () => {
    expect(placeOfPhone("+378 0549 555001").country).toBe("SM");
    expect(placeOfPhone("+7 495 555 01 02").country).toBe("RU");
    const r = proposeSplit(ileDeBeaute);
    expect(r.split).toBe(true);
    expect(r.reason).toContain("two company domains");
    expect(r.groups).toEqual([["info@iledebeaute.net"], ["zakaz@iledebeaute.ru"]]);
  });

  it('Alex Perfumes El Paso vs Italy → reject "country mismatch"', () => {
    const r = scoreCandidate(alexElPaso, alexItaly);
    expect(r.decision).toBe("reject");
    expect(r.reason).toContain("country mismatch");
    expect(r.reason).toContain("IT");
  });

  it('Duty Free Group vs Vida Duty Free Group → reject "common-word name"', () => {
    expect(isCommonWordName("Duty Free Group")).toBe(true);
    expect(isCommonWordName("Alex Perfumes")).toBe(false);
    const r = scoreCandidate(dutyFree, vidaDutyFree);
    expect(r).toMatchObject({ decision: "reject", score: 0 });
    expect(r.reason).toContain("common-word name");
  });

  it("Bellsouth / Eim provider grouping → reject", () => {
    for (const d of ["bellsouth.net", "eim.ae", "gmail.com", "yahoo.com.mx", "swbell.net", "prodigy.net.mx"]) expect(isProviderDomain(d)).toBe(true);
    for (const d of ["perfumeperfect.com", "mail.nandansons.com", "iledebeaute.ru"]) expect(isProviderDomain(d)).toBe(false);
    expect(isProviderName("Bellsouth")).toBe(true);
    expect(isProviderName("Eim")).toBe(true);
    const split = proposeSplit(bellsouth);
    expect(split.split).toBe(true);
    expect(split.reason).toContain("provider grouping");
    expect(split.groups).toHaveLength(8);
    const r = scoreCandidate(bellsouth, { kind: "phone", value: "305-555-0155", sourceType: "own_site", sourceUrl: "https://www.bellsouth.net/" });
    expect(r.decision).toBe("reject");
    expect(r.reason).toContain("provider domain cannot group");
  });

  it("Perfume Hut NY on file vs email on Sandusky OH mall page → tenant page wins", () => {
    const r = scoreCandidate(perfumeHut, sanduskyMall);
    expect(r).toMatchObject({ decision: "apply", key: "email_on_page", score: 80 });
  });

  it("Harish at RS Trading + Liberty → both allowed", () => {
    const r = personBelongs(harish, harishCompanies);
    expect(r.links.map((l) => [l.companyId, l.via])).toEqual([["rs-trading", "company email"], ["liberty", "company email"]]);
    expect(r.mergeAway).toEqual([]);
  });

  it("Katie Forget 2017/2019/2025 → current = latest", () => {
    const r = personBelongs(katie, katieCompanies);
    expect(r.links.map((l) => [l.companyId, l.status])).toEqual([["first", "former"], ["second", "former"], ["third", "current"]]);
  });

  it("info@/sales@ → mailbox not person", () => {
    expect(personBelongs({ emails: ["info@perfumeperfect.com"] }, [])).toMatchObject({ kind: "mailbox", department: "general", links: [] });
    expect(personBelongs({ emails: ["sales@perfumeperfect.com"] }, [])).toMatchObject({ kind: "mailbox", department: "sales" });
    expect(mailboxOf("katie@firstperfumes.com")).toBeNull();
  });

  it("typo email .con / proo → linked to valid", () => {
    expect(linkTypoEmail("orders@perfumepro.con", ["orders@perfumepro.com"])).toMatchObject({ linkedTo: "orders@perfumepro.com", undeliverable: true });
    expect(linkTypoEmail("orders@perfumeproo.com", ["orders@perfumepro.com"])).toMatchObject({ linkedTo: "orders@perfumepro.com", undeliverable: true });
    expect(linkTypoEmail("joe@sbcglobel.net", ["joe@sbcglobal.net"]).linkedTo).toBe("joe@sbcglobal.net");
    expect(linkTypoEmail("someone@otherstore.com", ["orders@perfumepro.com"]).linkedTo).toBeNull();
  });
});

describe("contact match rules — places and thresholds", () => {
  it("placeOfPhone knows every area and country code of the order", () => {
    const table: Record<string, string[]> = { FL: ["305", "786", "954", "754"], NJ: ["908", "732", "201", "973"], NY: ["212", "718", "917", "516", "631"], CA: ["213", "310", "323", "714", "619"], TX: ["956", "210", "713", "972", "214", "469"], PR: ["787"] };
    for (const [region, codes] of Object.entries(table)) for (const c of codes) {
      expect(placeOfPhone(`(${c}) 555-0100`)).toEqual({ country: "US", region });
      expect(placeOfPhone(`+1 ${c} 555 0100`)).toEqual({ country: "US", region });
    }
    for (const [code, country] of [["+52", "MX"], ["+57", "CO"], ["+971", "AE"], ["+34", "ES"], ["+378", "SM"], ["+7", "RU"], ["+852", "HK"]] as const)
      expect(placeOfPhone(`${code} 555 010 0100`).country).toBe(country);
    expect(placeOfPhone("555-0100")).toEqual({ country: null, region: null });
    expect(placeOfPhone("(999) 555-0100")).toEqual({ country: null, region: null });
  });

  it("placeOfRecord reads the address first, then the phones, then the domain ending", () => {
    expect(placeOfRecord({ city: "Laredo", phones: ["305-555-0100"] })).toEqual({ country: "US", region: "TX", from: "address" });
    expect(placeOfRecord({ phones: ["+52 867 555 0100"] })).toEqual({ country: "MX", region: null, from: "phone" });
    expect(placeOfRecord({ emails: ["ventas@perfumeria.mx"] })).toEqual({ country: "MX", region: null, from: "tld" });
    expect(placeOfRecord({ emails: ["someone@yahoo.com.mx"] }).from).toBe("none");
  });

  it("scoreCandidate uses the thresholds 80 and 50", () => {
    expect(THRESHOLD).toEqual({ apply: 80, queue: 50 });
    const rec: CompanyRecord = { name: "Nandansons", state: "NJ", phones: ["908-555-0101"], emails: ["sales@nandansons.com"] };
    expect(scoreCandidate(rec, { kind: "address", value: "55 Mayfield Ave", sourceType: "own_site", sourceUrl: "https://nandansons.com/contact" })).toMatchObject({ decision: "apply", score: 85, key: "company_domain" });
    expect(scoreCandidate(rec, { kind: "address", value: "55 Mayfield Ave", sourceType: "linkedin", sourceUrl: "https://linkedin.com/company/x", pagePhones: ["908 555 0101"] })).toMatchObject({ decision: "queue", score: 65, key: "phone_equal" });
    expect(scoreCandidate(rec, { kind: "address", value: "55 Mayfield Ave", sourceType: "own_site", sourceUrl: "https://unrelated-store.com" })).toMatchObject({ decision: "reject", score: 30 });
    expect(scoreCandidate(rec, { kind: "phone", value: "732-555-0109", sourceType: "tenant_page", sourceUrl: "https://mall.example/stores", pagePhones: ["908-555-0101"], onFile: { value: "908-555-0101", sourceType: "own_site" } }).score).toBe(40);
  });
});

describe("contact match rules — design section 11, every scenario", () => {
  it("§11.01 same name, different companies", () => {
    expect(scoreCandidate(alexElPaso, alexItaly).decision).toBe("reject");
    expect(scoreCandidate(dutyFree, vidaDutyFree).decision).toBe("reject");
    const sameTown: Candidate = { kind: "phone", value: "915-555-0144", sourceType: "own_site", sourceUrl: "https://alexperfumes-elpaso.com", pageName: "Alex Perfumes", place: { city: "El Paso", state: "TX" } };
    expect(scoreCandidate(alexElPaso, sameTown)).toMatchObject({ key: "name_and_place", score: 65, decision: "queue" });
  });

  it("§11.02 one record holds two companies", () => {
    expect(proposeSplit(ileDeBeaute).split).toBe(true);
    expect(proposeSplit(bellsouth).split).toBe(true);
    expect(proposeSplit({ name: "Nandansons", emails: ["sales@nandansons.com", "ar@nandansons.com"] }).split).toBe(false);
    expect(proposeSplit({ name: "Mixed", phones: ["305-555-0100", "+39 02 5550 1234"] }).reason).toContain("two countries");
  });

  it("§11.03 one company spread over several records", () => {
    const a = { id: "paris-1", name: "Paris Fragrance, Inc.", phones: ["972-555-0112"], historyCount: 2 };
    const b = { id: "paris-2", name: "Paris Fragrance Inc", phones: ["(972) 555-0112"], historyCount: 14 };
    expect(relateRecords(a, b)).toMatchObject({ action: "merge", survivor: "paris-2" });
    expect(relateRecords({ id: "pp-1", name: "Price Point", website: "https://pricepointny.com" }, { id: "pp-2", name: "PricePoint NY", emails: ["info@pricepointny.com"] })).toMatchObject({ action: "merge", reason: "equal domain" });
  });

  it("§11.04 person stored as a company", () => {
    const r = personBelongs(
      { name: "Raman Mehta", emails: ["ramanmehta@yahoo.com"], place: { state: "NJ" } },
      [{ id: "perfume-plus", name: "Perfume Plus", state: "NJ", contacts: [{ name: "Raman Mehta" }] }, { id: "raman-mehta", name: "Raman Mehta", personNamed: true }],
    );
    expect(r.links).toEqual([expect.objectContaining({ companyId: "perfume-plus", via: "full name + place" })]);
    expect(r.mergeAway).toEqual(["raman-mehta"]);
    expect(personBelongs({ name: "Raman Mehta", emails: ["ramanmehta@yahoo.com"] }, [{ id: "perfume-plus", name: "Perfume Plus", state: "NJ", contacts: [{ name: "Raman Mehta" }] }]).links).toEqual([]);
  });

  it("§11.05 one person, several companies", () => {
    expect(personBelongs(harish, harishCompanies).links).toHaveLength(2);
    // The same email cannot carry him into a second company: each link needs its own evidence.
    expect(personBelongs({ name: "Harish", emails: ["harish@rstrading.com"] }, harishCompanies).links.map((l) => l.companyId)).toEqual(["rs-trading"]);
  });

  it("§11.06 person changed employer", () => {
    const r = personBelongs(katie, katieCompanies);
    expect(r.links.filter((l) => l.status === "current").map((l) => l.companyId)).toEqual(["third"]);
    expect(r.links.find((l) => l.companyId === "first")).toMatchObject({ status: "former", lastSeen: "2017-05-02" });
  });

  it("§11.07 generic mailbox mistaken for a person", () => {
    expect(mailboxOf("accounting@nandansons.com")).toBe("accounting");
    expect(mailboxOf("ventas@perfumeria.mx")).toBe("sales");
    expect(personBelongs({ emails: ["accounting@nandansons.com"] }, [{ id: "nandansons", name: "Nandansons", domains: ["nandansons.com"] }]).kind).toBe("mailbox");
  });

  it("§11.08 a phone card mixing two companies' numbers", () => {
    const r = assignPhoneCard(["908-555-0101", "732-555-0102", "305-555-0103"], [pricePoint, nandansons]);
    expect(r).toMatchObject({ companyId: "nandansons", flagged: ["305-555-0103"] });
    expect(assignPhoneCard(["419-555-0100"], [pricePoint, nandansons]).companyId).toBeNull();
  });

  it("§11.09 shared office line between related companies", () => {
    const manum = { id: "manum", name: "Manum Corp", phones: ["212-555-0155"] };
    const distributors = { id: "perfume-distributors", name: "Perfume Distributors Inc", phones: ["(212) 555-0155"] };
    expect(relateRecords(manum, distributors)).toMatchObject({ action: "related" });
    expect(relateRecords({ ...manum, registryId: "NY-123" }, { ...distributors, registryId: "NY-123" }).action).toBe("merge");
  });

  it("§11.10 chain with many stores", () => {
    const stores = [{ id: "sandusky", city: "Sandusky", state: "OH", phones: ["419-555-0120"] }, { id: "manhattan", city: "New York", state: "NY", phones: ["212-555-0121"] }];
    expect(attachToLocation(stores, { phones: ["(419) 555-0120"] })).toBe("sandusky");
    expect(attachToLocation(stores, { place: { city: "New York" } })).toBe("manhattan");
    expect(attachToLocation(stores, { place: { city: "Miami" } })).toBeNull();
  });

  it("§11.11 no public footprint at all", () => {
    expect(researchStatus(allDone, 0)).toMatchObject({ status: "not_public", missing: [] });
    expect(researchStatus(allDone, 0).nextAction).toContain("ask by email");
    expect(researchStatus(allDone.slice(0, 3), 0).status).toBe("not_finished");
  });

  it("§11.12 email with a typo", () => {
    expect(linkTypoEmail("sales@nandansons.con", ["sales@nandansons.com"])).toMatchObject({ linkedTo: "sales@nandansons.com", undeliverable: true });
    expect(linkTypoEmail("sales@unknownshop.con", [])).toMatchObject({ linkedTo: null, undeliverable: true });
  });

  it("§11.13 two sources disagree", () => {
    const r = rankSources({ value: "1 Broadway, New York", sourceType: "import" }, { value: "4314 Milan Rd, Sandusky", sourceType: "tenant_page" });
    expect(r.winner.value).toBe("4314 Milan Rd, Sandusky");
    expect(r.loser.value).toBe("1 Broadway, New York");
    expect(r.reason).toContain("tenant page outranks import");
    expect(SOURCE_WEIGHT.own_site).toBeGreaterThan(SOURCE_WEIGHT.tenant_page);
  });

  it("§11.14 site dead or changed after we read it", () => {
    expect(nextSourcesAfter("site_dead")).toEqual(expect.arrayContaining(["registry", "linkedin"]));
    expect(nextSourcesAfter("site_dead")).not.toContain("own_site");
    expect(valueInEvidence("phone", "(908) 555-0101", "Saved 2026-11-02. Call 908.555.0101 for wholesale.")).toBe(true);
  });

  it("§11.15 business closed or moved", () => {
    const now = new Date("2026-12-13T00:00:00Z");
    expect(pageState({ text: "RBT Trading has ceased operations.", date: "2026-10-01" }, now)).toBe("closed");
    expect(pageState({ text: "Exhibitor list, booth 214", date: "2023-06-01" }, now)).toBe("stale");
    expect(pageState({ text: "Visit our showroom", date: "2026-03-01" }, now)).toBe("ok");
  });

  it("§11.16 foreign formats and languages", () => {
    expect(normalizePhone("+378 0549 555001", { country: "San Marino" })).toEqual({ e164: "+3780549555001", country: "SM", agreesWithAddress: "agree" });
    expect(normalizePhone("00971 4 555 0100", { city: "Dubai" })).toMatchObject({ e164: "+97145550100", country: "AE", agreesWithAddress: "agree" });
    expect(normalizePhone("(305) 555-0100", { country: "Italy" })).toMatchObject({ e164: "+13055550100", agreesWithAddress: "disagree" });
    expect(normalizePhone("555-0100").e164).toBeNull();
    for (const w of ["impressum", "aviso legal", "contatti", "контакты"]) expect(CONTACT_PAGE_WORDS).toContain(w);
  });

  it("§11.17 not a perfume business", () => {
    expect(classifyBusiness("SERVICIO DE CARGA LAREDO — trucking and freight, Departamento de Trafico")).toEqual({ notPerfume: true, trade: "trucking / freight" });
    expect(classifyBusiness("Farmacia del Centro, abierta 24 horas")).toMatchObject({ notPerfume: true, trade: "pharmacy" });
    expect(classifyBusiness("Wholesale fragrances and perfume, we ship by freight")).toEqual({ notPerfume: false, trade: null });
  });

  it("§11.18 AI summary or directory says something the page does not", () => {
    for (const sourceType of ["search_summary", "directory", "people_search", "press"] as const)
      expect(scoreCandidate(perfumeHut, { ...sanduskyMall, sourceType })).toMatchObject({ decision: "reject", score: 0 });
    expect(scoreCandidate(perfumeHut, { ...sanduskyMall, sourceType: "directory" }).reason).toContain("not evidence");
    expect(valueInEvidence("address", "4314 Milan Rd", "Perfume Hut — Sandusky Mall")).toBe(false);
  });

  it("§11.19 search provider blocks or credit runs out", () => {
    const blocked: Attempt[] = allDone.map((a) => (a.method === "exact_email_search" ? { ...a, outcome: "blocked" } : a));
    expect(researchStatus(blocked, 0)).toMatchObject({ status: "not_finished", missing: ["exact_email_search"] });
    expect(spendGuard(8.11, 10, 0.007).allowed).toBe(true);
    expect(spendGuard(9.996, 10, 0.007)).toMatchObject({ allowed: false });
    expect(spendGuard(9.996, 10, 0.007).reason).toContain("stopped before the credit ends");
  });

  it("§11.20 a worker stops, a tab reloads, the Mac link drops", () => {
    expect(jobKey("c-1", "registry")).toBe(jobKey("c-1", "registry"));
    expect(jobKey("c-1", "registry")).not.toBe(jobKey("c-1", "linkedin"));
    expect(pendingMethods([{ method: "owner_data", outcome: "done" }, { method: "own_site", outcome: "error" }])).toEqual(METHODS.filter((m) => m !== "owner_data"));
    expect(pendingMethods(allDone)).toEqual([]);
  });

  it("§11.21 a coder or agent skips steps or invents a value", () => {
    const page = "Perfume Perfect — 8300 NW 53rd St, Doral FL — (305) 555-0142";
    expect(valueInEvidence("phone", "305-555-0142", page)).toBe(true);
    expect(valueInEvidence("phone", "305-555-0143", page)).toBe(false);
    expect(valueInEvidence("address", "8300 NW 53rd St", page)).toBe(true);
    expect(valueInEvidence("address", "8300 NW 35th St", page)).toBe(false);
    expect(researchStatus([{ method: "exact_email_search", outcome: "done" }, { method: "name_place_search", outcome: "done" }], 0).status).toBe("not_finished");
  });

  it("§11.22 a rule is too strict or too loose", () => {
    expect(rescoreAll(avado, [avadoLinkedIn]).map((s) => s.decision)).toEqual(["apply"]);
    expect(rescoreAll(alexElPaso, [alexItaly]).map((s) => s.decision)).toEqual(["reject"]);
    const former: Candidate = { ...avadoLinkedIn, linkedin: { headline: "Former Sales Director at Avado", role: "Sales Director" } };
    expect(scoreCandidate(avado, former)).toMatchObject({ decision: "reject", reason: "former employee: not added" });
    const otherTown: Candidate = { ...avadoLinkedIn, place: { city: "Los Angeles" } };
    expect(scoreCandidate(avado, otherTown).reason).toContain("region mismatch");
  });

  it("§11.23 the owner knows something the web does not", () => {
    const ruling: Candidate = { kind: "belongs_to_company", value: "liberty", sourceType: "owner_ruling" };
    expect(scoreCandidate({ name: "Roma" }, ruling)).toEqual({ score: 100, decision: "apply", reason: "owner ruling", key: "owner_ruling" });
    expect(SOURCE_WEIGHT.owner_ruling).toBe(Math.max(...Object.values(SOURCE_WEIGHT)));
  });

  it("§11.24 wrong automatic write", () => {
    expect(undoWrite({ field: "phone", value: "305-555-0199", previous: "305-555-0142", sourceType: "tenant_page" })).toMatchObject({ field: "phone", value: "305-555-0142" });
    expect(undoWrite({ field: "city", value: "Sandusky", previous: null, sourceType: "tenant_page" }).value).toBeNull();
    expect(adjustSourceWeight(SOURCE_WEIGHT.tenant_page, 1)).toBe(15);
    expect(adjustSourceWeight(SOURCE_WEIGHT.linkedin, 9)).toBe(0);
  });
});

describe("contact match rules — lead review fixes (ROUND 134.2)", () => {
  const perfumePerfect: CompanyInput = { id: "perfume-perfect", name: "Perfume Perfect", domains: ["perfumeperfect.com"], contacts: [{ name: "Sunny Malhotra", phones: ["(305) 555-0142"] }] };
  const sunny = { name: "Sunny Malhotra", emails: ["sunny.malhotra@gmail.com"], phones: ["305-555-0142"] };

  it("F1 person-named company of another person is never merged away", () => {
    const r = personBelongs(sunny, [perfumePerfect, { id: "sunny-malhotra", name: "Sunny Malhotra", personNamed: true }, { id: "denis-bottger", name: "Denis Bottger", personNamed: true }]);
    expect(r.links.map((l) => l.companyId)).toEqual(["perfume-perfect"]);
    expect(r.mergeAway).toEqual(["sunny-malhotra"]);
  });

  it("F1 a company holding only this person's emails is merged away; a real company with the same name is not", () => {
    const r = personBelongs(sunny, [perfumePerfect, { id: "gmail-record", name: "sunny.malhotra@gmail.com", emails: ["Sunny.Malhotra@gmail.com"] }, { id: "other", name: "Other Person", personNamed: true, emails: ["other@gmail.com"] }]);
    expect(r.mergeAway).toEqual(["gmail-record"]);
    expect(personBelongs(sunny, [perfumePerfect, { id: "sunny-malhotra-llc", name: "Sunny Malhotra" }]).mergeAway).toEqual([]);
  });

  const linkedIn = (company: string, place: { city?: string; state?: string; country?: string }): Candidate => (
    { kind: "person_name", value: "Maria Lopez", sourceType: "linkedin", sourceUrl: "https://www.linkedin.com/in/maria-lopez", linkedin: { headline: `Sales Director at ${company}`, role: "Sales Director" }, place });

  it("F2 common-word name + country only is queued, not applied", () => {
    for (const name of ["Duty Free Group", "Perfume World", "Alex Perfumes"]) {
      expect(isWeakName(name)).toBe(true);
      const r = scoreCandidate({ name, country: "United States" }, linkedIn(name, { country: "USA" }));
      expect(r.decision).toBe("queue");
      expect(r.score).toBeGreaterThanOrEqual(50);
      expect(r.score).toBeLessThan(80);
    }
  });

  it("F2 common-word name + same state is applied", () => {
    expect(scoreCandidate({ name: "Duty Free Group", state: "TX" }, linkedIn("Duty Free Group", { city: "Laredo" }))).toMatchObject({ decision: "apply", score: 80 });
    expect(scoreCandidate({ name: "Alex Perfumes", city: "El Paso", state: "TX" }, linkedIn("Alex Perfumes", { state: "Texas" }))).toMatchObject({ decision: "apply", score: 80 });
    expect(scoreCandidate({ name: "Alex Perfumes", city: "El Paso", state: "TX" }, linkedIn("Alex Perfumes", { state: "NY" })).decision).toBe("reject");
  });

  it("F2 distinctive name + country only is applied (Avado)", () => {
    // A distinctive name of 8+ letters applies on country agreement alone.
    expect(isWeakName("Nandansons")).toBe(false);
    expect(scoreCandidate({ name: "Nandansons", country: "US" }, linkedIn("Nandansons", { country: "United States" }))).toMatchObject({ decision: "apply", score: 80 });
    // Avado itself is 5 letters: it applies because 305 and Miami agree on the STATE, the real case of 2026-12-13 ...
    expect(scoreCandidate(avado, avadoLinkedIn)).toMatchObject({ decision: "apply", score: 80 });
    // ... and with country-only agreement the 8-letter rule sends it to the queue (flagged to the lead in the PR).
    expect(scoreCandidate({ name: "Avado", country: "US" }, linkedIn("Avado", { country: "US" })).decision).toBe("queue");
  });

  it("F2 a key match applies a common-word name without a region", () => {
    const r = scoreCandidate({ name: "Perfume World", country: "US", phones: ["305-555-0166"] }, { ...linkedIn("Perfume World", { country: "US" }), pagePhones: ["(305) 555-0166"] });
    expect(r).toMatchObject({ decision: "apply", key: "phone_equal" });
  });
});

describe("sameFieldValue — an equal value is a confirmation, never a question for the owner (ROUND 138.2)", () => {
  it("same phone on the last 10 digits", () => {
    expect(sameFieldValue("phone", "+1 (305) 633-6650", "305.633.6650")).toBe(true);
    expect(sameFieldValue("phone", "0981 701701", "(+595) 981 701 701")).toBe(true); // the same number with and without the country code
    expect(sameFieldValue("phone", "(954) 866-5944", "305-633-6260")).toBe(false); // a real question
    expect(sameFieldValue("phone", "633-66", "633-66")).toBe(false); // under 7 digits is not a phone
  });
  it("same text without case, accents, spaces and punctuation", () => {
    expect(sameFieldValue("city", "Ciudad de México", "CIUDAD  DE MEXICO.")).toBe(true);
    expect(sameFieldValue("city", "Miami", "Doral")).toBe(false);
  });
  it("St. equals Street — the Rebaamericas case", () => {
    expect(sameFieldValue("address", "6990 NW 25th St.", "6990 NW 25th St.")).toBe(true);
    expect(sameFieldValue("address", "6990 NW 25th St.", "6990 nw 25th Street")).toBe(true);
    expect(sameFieldValue("address", "6990 NW 25th St", "6991 NW 25th St")).toBe(false);
  });
  it("Ste equals Suite", () => {
    expect(sameFieldValue("address", "8000 Harwin Dr Ste 240", "8000 Harwin Drive, Suite 240")).toBe(true);
    expect(sameFieldValue("address", "8000 Harwin Dr Ste 240", "8000 Harwin Dr Ste 275")).toBe(false);
  });
  it("# is ignored", () => {
    expect(sameFieldValue("address", "255 NE 3rd Avenue #312", "255 NE 3rd Ave 312")).toBe(true);
  });
  it("website on host", () => {
    expect(sameFieldValue("website", "notino.com", "https://www.notino.com/contact/")).toBe(true);
    expect(sameFieldValue("website", "iledebeaute.net", "https://iledebeaute.ru")).toBe(false);
  });
  it("street found on the page equals the full line on file that holds it", () => {
    expect(sameFieldValue("address", "Av. Luis Maria Argaña", "Av. Luis Maria Argaña, Cd. del Este 100135, Paraguay")).toBe(false); // no house number in the shared part
    expect(sameFieldValue("address", "3690 NW 62nd St", "3690 NW 62nd St Miami, FL 33147")).toBe(true);
    expect(sameFieldValue("address", "3690 NW 62nd St Miami", "3690 NW 62 Street")).toBe(true); // the page line also holds the city
    expect(sameFieldValue("address", "89 Manor Farm Rd", "Unit 4, Innovation Park, 89 Manor Farm Rd, Wembley HA0 1BA, UK")).toBe(true);
    expect(sameFieldValue("address", "3690", "3690 NW 62nd St")).toBe(false); // one token is not an address
    expect(sameFieldValue("address", "1428 S Grove Ave #C", "1240 Quarry St")).toBe(false);
  });
  it("20 ST equals 20th St", () => {
    expect(sameFieldValue("address", "2319 NW 20 ST", "2319 NW 20th St, Miami, FL 33142, USA")).toBe(true);
  });
  it("a unit on one side only is the same building; two different units are not", () => {
    expect(sameFieldValue("address", "320 Roebling St. #111", "320 Roebling St, Brooklyn, NY 11211, USA")).toBe(true);
    expect(sameFieldValue("address", "11250 Harry Hines Blvd, Ste 114", "11250 Harry Hines Blvd Ste 120")).toBe(false);
  });
  it("USA equals United States", () => {
    expect(sameFieldValue("country", "USA", "United States")).toBe(true);
    expect(sameFieldValue("country", "México", "MX")).toBe(true);
    expect(sameFieldValue("country", "Mexico", "United States")).toBe(false);
  });
  it("a US state by name equals its code, in any case (ROUND 179.10)", () => {
    expect(sameFieldValue("state", "California", "CA")).toBe(true);
    expect(sameFieldValue("state", "ny", "New York")).toBe(true);
    expect(sameFieldValue("state", "Baja California", "CA")).toBe(false);
    expect(sameFieldValue("state", "TX", "Florida")).toBe(false);
  });
  it("social page on host and path", () => {
    expect(sameFieldValue("facebook", "https://www.facebook.com/joesperfumes/", "facebook.com/JoesPerfumes")).toBe(true);
    expect(sameFieldValue("facebook", "https://www.facebook.com/joesperfumes", "https://www.facebook.com/joes")).toBe(false);
  });
  it("same phone written with and without its country code, trunk zero or extension (ROUND 139.2 class A)", () => {
    expect(sameFieldValue("phone", "+31 (0) 649990979", "+31649990979")).toBe(true);
    expect(sameFieldValue("phone", "+34 938 939 609", "938 93 96 09")).toBe(true);
    expect(sameFieldValue("phone", "+595 61 501 108", "(061) 501 108")).toBe(true);
    expect(sameFieldValue("phone", "+507 303 - 1444", "303-1444")).toBe(true);
    expect(sameFieldValue("phone", "305-633-6650 ext. 12", "(305) 633-6650")).toBe(true);
    expect(sameFieldValue("phone", "001 305 633 6650", "+1 (305) 633-6650")).toBe(true);
    expect(sameFieldValue("phone", "+94 113 418 686", "0113 418 686")).toBe(true);
    expect(sameFieldValue("phone", "(+55) 53 8114-8097", "(53) 98114-8097")).toBe(false); // a digit was added: not the same string of digits
    expect(sameFieldValue("phone", "+1 305 633 6650", "633-6650")).toBe(false); // the area code is not a country code
    expect(sameFieldValue("phone", "+595 21 300 543", "(061) 501 108")).toBe(false);
  });
  it("a sub-domain is the same website", () => {
    expect(sameFieldValue("website", "megastore.perfumeland.com", "www.perfumeland.com")).toBe(true);
    expect(sameFieldValue("website", "generalperfume.com", "www.generalperfumes.com")).toBe(false);
  });
  it("a blank value is never the same as anything", () => {
    expect(sameFieldValue("phone", null, "305-633-6650")).toBe(false);
    expect(sameFieldValue("address", "", "")).toBe(false);
  });
});


describe("ROUND 145.2 — the owner's queue holds only questions", () => {
  it("R1 a host found as the company name is not a question: Hermosa Beauty Boutique", () => {
    expect(nameQuestion("hermosabeautyboutique.com", "Hermosa Beauty Boutique")).toMatchObject({ decision: "rejected", reason: "name on file is more specific", rule: "name:host" });
    expect(nameQuestion("https://www.rex-trading.com/", "Rex Trading").rule).toBe("name:host");
  });
  it("R1 an email found as the company name is not a question", () => {
    expect(nameQuestion("sales@rex-trading.com", "Rex Trading")).toMatchObject({ decision: "rejected", rule: "name:email" });
  });
  it("R1 the name on file with a parenthesised place is more specific: Perfume Plus (Manchester CT)", () => {
    expect(nameQuestion("Perfume Plus", "Perfume Plus (Manchester CT)")).toMatchObject({ decision: "rejected", reason: "name on file is more specific", rule: "name:equal" });
    expect(nameQuestion("Fragrance Depot", "Fragrance Depot (Dallas)").decision).toBe("rejected");
  });
  it("R1 equal after punctuation and legal suffix is not a question: B & S Fragrances", () => {
    expect(nameQuestion("La Esperanza Fragrances LLC", "La Esperanza Fragrances, L.L.C.").decision).toBe("rejected");
    expect(nameQuestion("Sun Moon Perfumes Inc", "Sun Moon Perfumes")).toMatchObject({ decision: "rejected", rule: "name:equal" });
    expect(nameQuestion("Avado Global Trading LLC", "Avado Global Trading").decision).toBe("rejected");
  });
  it("R1 the same letters spaced differently: the name on file in words is kept, a run-together name on file is a question", () => {
    expect(nameQuestion("MinMaxDeals LLC", "Min Max Deals")).toMatchObject({ decision: "rejected", reason: "name on file is more specific", rule: "name:equal-unspaced" });
    expect(nameQuestion("HARRYARTHURSUPPLIES LTD", "Harry Arthur Supplies").decision).toBe("rejected");
    expect(nameQuestion("Mont Royal Miami LLC", "Montroyalmiami")).toMatchObject({ decision: "queued", reason: "same name, written as separate words: Mont Royal Miami LLC", rule: "name:spaced" });
  });
  it("R1 a prefix or a part of the name on file is not a question: Perfuroma", () => {
    expect(nameQuestion("Perfuroma", "Perfuroma Designer fragrance")).toMatchObject({ decision: "rejected", rule: "name:prefix" });
    expect(nameQuestion("Designer fragrance", "Perfuroma Designer fragrance")).toMatchObject({ decision: "rejected", rule: "name:substring" });
  });
  it("R1 a longer name that contains the name on file stays a question: fuller legal name found", () => {
    const v = nameQuestion("Parfumerie Versailles, S. de R.L. de C.V.", "Versailles");
    expect(v).toMatchObject({ decision: "queued", rule: "name:fuller" });
    expect(v.reason).toBe("fuller legal name found: Parfumerie Versailles, S. de R.L. de C.V.");
  });
  it("R1 a different name stays the question it was: Prime Wholesale vs Prime Corner", () => {
    expect(nameQuestion("Prime Wholesale", "Prime Corner")).toMatchObject({ decision: "queued", reason: "found Prime Wholesale; on file Prime Corner", rule: "name:different" });
    expect(nameQuestion("Posh Perfumes & Cosmetics Inc", "Goldy Breier").decision).toBe("queued");
  });
  it("R3 a person printed with a role on the company's own page stays a question: add this person?", () => {
    for (const sourceType of ["own_site", "own_social", "registry"])
      expect(personQuestion({ name: "Ana Lopez", role: "Purchasing Manager", sourceType })).toMatchObject({ decision: "queued", reason: "add this person? Ana Lopez — Purchasing Manager", rule: "person:with-role" });
  });
  it("R3 a name with no role is not a question", () => {
    expect(personQuestion({ name: "Ana Lopez", sourceType: "own_site" })).toMatchObject({ decision: "rejected", reason: "name printed with no role", rule: "person:no-role" });
    expect(personQuestion({ name: "Ana Lopez", role: "  ", sourceType: "registry" }).decision).toBe("rejected");
  });
  it("R3 a LinkedIn profile is not the company's own page", () => {
    expect(personQuestion({ name: "Ana Lopez", role: "CEO", sourceType: "linkedin" })).toMatchObject({ decision: "rejected", rule: "person:linkedin" });
  });
  it("R3 a mailbox word is not a person", () => {
    expect(isMailboxName("Info")).toBe(true);
    expect(isMailboxName("Sales Department")).toBe(true);
    expect(isMailboxName("Customer Service")).toBe(true);
    expect(isMailboxName("Ana Lopez")).toBe(false);
    expect(personQuestion({ name: "Sales Department", role: "Sales", sourceType: "own_site" })).toMatchObject({ decision: "rejected", reason: "mailbox word, not a person", rule: "person:mailbox" });
  });
  it("R3 a person from the owner's own mail is left as it was", () => {
    expect(personQuestion({ name: "Ana Lopez", sourceType: "owner_mail" })).toMatchObject({ decision: "queued", reason: "person not on file: never applied", rule: "person:other-source" });
  });
  it("R4 a person on file with a blank title is the question: title for <name>", () => {
    expect(titleQuestion({ name: "Ana Lopez", title: "Buyer", onFile: true, titleOnFile: " ", sourceType: "linkedin" })).toMatchObject({ decision: "queued", reason: "title for Ana Lopez: Buyer", rule: "title:blank" });
  });
  it("R4 a different title is a question with both; the same title is a confirmation", () => {
    expect(titleQuestion({ name: "Ana Lopez", title: "Export Dept", onFile: true, titleOnFile: "Export Assistant", sourceType: "linkedin" }))
      .toMatchObject({ decision: "queued", reason: "found title Export Dept for Ana Lopez; on file Export Assistant", rule: "title:different" });
    expect(titleQuestion({ name: "Ana Lopez", title: "purchasing manager", onFile: true, titleOnFile: "Purchasing  Manager", sourceType: "own_site" })).toMatchObject({ decision: "applied", rule: "title:same" });
  });
  it("R4 a title for a person who is not on file follows the person rule", () => {
    expect(titleQuestion({ name: "Gene Rosenberg", title: "President", onFile: false, sourceType: "linkedin" }).rule).toBe("person:linkedin");
    expect(titleQuestion({ name: "Gene Rosenberg", title: "President", onFile: false, sourceType: "registry" })).toMatchObject({ decision: "queued", reason: "add this person? Gene Rosenberg — President" });
  });
});

describe("ROUND 148.2 — lead ruling 12-14-2026: the company's own email domain redirects to the page's host", () => {
  const dfg = { id: "dfg", name: "Duty Free Group", emails: ["alejandro@dutyfreegroup.es"], phones: [] };
  // The page prints no mailbox of the company here, so the redirect is the only possible key (a printed own-domain mailbox is a key of its own since 149.2).
  const found = { kind: "phone" as const, value: "+34 961 101 995", sourceType: "own_site" as const, sourceUrl: "https://wearedfgroup.com/", pageEmails: ["press@wearedfgroup.com"] };

  it("case 1 — a redirect from the record's own email domain is the key company_domain, and the reason names both hosts", () => {
    expect(scoreCandidate(dfg, found)).toMatchObject({ decision: "reject", key: "none" });   // without the redirect: no identity key
    const r = scoreCandidate(dfg, { ...found, redirectedFrom: "dutyfreegroup.es" });
    expect(r).toMatchObject({ decision: "apply", score: 85, key: "company_domain" });
    expect(r.reason).toContain("dutyfreegroup.es redirects to wearedfgroup.com");
    expect(scoreCandidate(dfg, { ...found, redirectedFrom: "https://www.dutyfreegroup.es/" }).key).toBe("company_domain");
  });
  it("case 2 — a redirect from a domain that is not one of the record's email domains is no key", () => {
    expect(scoreCandidate(dfg, { ...found, redirectedFrom: "some-other-firm.com" })).toMatchObject({ decision: "reject", key: "none" });
    expect(scoreCandidate(dfg, { ...found, redirectedFrom: "" }).key).toBe("none");
  });
  it("case 3 — a free-mail domain never carries a redirect, and a redirect to the same host adds nothing to the reason", () => {
    const gmail = { id: "g", name: "Duty Free Group", emails: ["dutyfree@gmail.com"], phones: [] };
    expect(scoreCandidate(gmail, { ...found, pageEmails: [], redirectedFrom: "gmail.com" }).key).toBe("none");
    const same = scoreCandidate(dfg, { ...found, sourceUrl: "https://dutyfreegroup.es/contact", redirectedFrom: "dutyfreegroup.es" });
    expect(same.key).toBe("company_domain");
    expect(same.reason).not.toContain("redirects");
  });
  it("case 4 — the company's page on a social network reached by the redirect is own_social: 55 + 25 = apply", () => {
    const r = scoreCandidate(dfg, { ...found, sourceType: "own_social", sourceUrl: "https://www.facebook.com/dutyfreegroup", pageEmails: [], redirectedFrom: "dutyfreegroup.es" });
    expect(r).toMatchObject({ decision: "apply", score: 80, key: "company_domain" });
    expect(r.reason).toContain("dutyfreegroup.es redirects to facebook.com");
  });
});

describe("ROUND 149.2 — lead ruling 12-14-2026: a mailbox at the company's own domain printed on the page is an identity key", () => {
  const hut = { id: "hut", name: "Perfume Hut", emails: ["owner@perfumehut.com"], phones: [] };
  const base = { kind: "phone" as const, value: "(419) 555-0142", sourceUrl: "https://www.sanduskymall.com/stores/perfume-hut" };
  const others = Array.from({ length: 39 }, (_, i) => `contact${i}@exhibitor${i}.com`);

  it("own-domain mailbox on a mall tenant page → key company_domain (55) + tenant page (20)", () => {
    const r = scoreCandidate(hut, { ...base, sourceType: "tenant_page", pageEmails: ["sales@perfumehut.com", "office@sanduskymall.com"] });
    expect(r).toMatchObject({ key: "company_domain", score: 75, decision: "queue" });
    expect(r.reason).toContain("the page prints a mailbox at perfumehut.com");
    expect(scoreCandidate(hut, { ...base, sourceType: "own_social", sourceUrl: "https://www.facebook.com/perfumehut", pageEmails: ["sales@perfumehut.com"] }))
      .toMatchObject({ key: "company_domain", score: 80, decision: "apply" });
  });
  it("same mailbox on a 40-company directory page without the name on the row → no key; with the name on the row → key", () => {
    const listed = { ...base, sourceType: "tenant_page" as const, pageEmails: [...others, "sales@perfumehut.com"] };
    expect(scoreCandidate(hut, listed)).toMatchObject({ key: "none", decision: "reject" });
    expect(scoreCandidate(hut, { ...listed, mailboxRowNamesCompany: false }).key).toBe("none");
    expect(scoreCandidate(hut, { ...listed, mailboxRowNamesCompany: true })).toMatchObject({ key: "company_domain", score: 75 });
    expect(MANY_COMPANIES_DOMAINS).toBe(3);
    expect(scoreCandidate(hut, { ...base, sourceType: "tenant_page", pageEmails: ["a@one.com", "b@two.com", "sales@perfumehut.com"] }).key).toBe("none");
    // A directory is never evidence, whatever it prints.
    expect(scoreCandidate(hut, { ...listed, sourceType: "directory", mailboxRowNamesCompany: true })).toMatchObject({ score: 0, decision: "reject" });
  });
  it("provider domain → no key", () => {
    const gmail = { id: "g", name: "Perfume Hut", emails: ["perfumehut@gmail.com"], phones: [] };
    expect(scoreCandidate(gmail, { ...base, sourceType: "tenant_page", pageEmails: ["perfumehut.sales@gmail.com"] }).key).toBe("none");
    expect(scoreCandidate(gmail, { ...base, sourceType: "tenant_page", pageEmails: ["perfumehut.sales@gmail.com"], mailboxRowNamesCompany: true }).key).toBe("none");
    expect(scoreCandidate(hut, { ...base, sourceType: "tenant_page", pageEmails: ["sales@some-other-firm.com"] }).key).toBe("none");
  });
  // ROUND 159.2 — owner: "it must try to link cel phone contacts ... from leaked emails, vendors etc." Made-up people.
  it("159.2 card name with a company word + a person on that company → tier 1 (Edge-Manoj)", () => {
    const cos = [{ id: "edge", name: "Edge Perfume", people: ["Manoj Example", null] }, { id: "mavi", name: "Mavi", people: ["Miguel Example"] },
      { id: "pc", name: "Perfume Center of America, Inc.", people: ["Lakshmi Example"] }, { id: "e2", name: "Edgewater Trading", people: ["Ana Example"] }];
    expect(linkCardByName("Edge-Manoj", cos)).toMatchObject({ tier: 1, companyId: "edge", companyWord: "edge", personWord: "manoj" });
    expect(linkCardByName("Mavi Miguel 2", cos)).toMatchObject({ tier: 1, companyId: "mavi" });
    expect(linkCardByName("Perfume Center Lakshmi", cos).tier).toBeNull();          // "perfume" and "center" are generic words: no company word
    expect(linkCardByName("Manoj", cos).tier).toBeNull();                            // a person word alone is never a link
    expect(linkCardsByName(["Edge-Manoj", "Nobody"], cos).map((r) => r.tier)).toEqual([1, null]);
  });
  it("159.2 company word only → tier 2 queue when exactly one company carries it; two companies → none", () => {
    const cos = [{ id: "a", name: "Acme Lux", people: ["Zach Example"] }, { id: "b", name: "Bravo Scents", people: [] }, { id: "b2", name: "Bravo Imports", people: [] },
      { id: "a2", name: "Acme Beauty", people: ["Zach Example"] }];
    expect(linkCardByName("Bravo oficina", cos)).toMatchObject({ tier: null, companyId: null });
    expect(linkCardByName("Acme Zach", cos).tier).toBeNull();                         // two companies fit by word + person
    expect(linkCardByName("Acme Zach", cos.slice(0, 3))).toMatchObject({ tier: 1, companyId: "a" });
    expect(linkCardByName("Acme taller", cos.slice(0, 3))).toMatchObject({ tier: 2, companyId: "a", personWord: null });
    expect(linkCardByName("Lux Zach", cos.slice(0, 3)).tier).toBeNull();              // "lux" has 3 letters: not a company word
    // A company named after a person: its word is a person's name on other companies, so it never links on its own.
    const named = [{ id: "d", name: "Daniel Example", people: [] }, { id: "o", name: "Other Trading", people: ["Daniel Somebody", "Rita Example"] },
      { id: "p", name: "Premier Fragrance", people: ["Rita Example"] }, { id: "g", name: "Grupo Daniel", people: [] }];
    expect(linkCardByName("Daniel Montes", named.slice(0, 3)).tier).toBeNull();
    expect(linkCardByName("Premier Fragrances", named).tier).toBe(2);                 // "fragrances" is a generic word, never a person word
    expect(linkCardByName("Other Rita", named)).toMatchObject({ tier: 1, companyId: "o" });
  });
});
