-- PERFUME — vendor origin for imported (EXW) price lists (owner 12-11-2026 11:45 CT: "highlight the header on those that are
-- from outside the us, and put exw and the country, exw dubai, exw netherlands, exw hong kong, exw panama … another column
-- estimated with tarifs and freight"). NULL = a US vendor (price is compared as listed). A country = the list is EXW from there:
-- every comparison uses its estimated landed price (list × 1.10 tariff + $1.00 freight per piece, up to the next $0.25).
-- Lead band 202617730000. Idempotent.
ALTER TABLE perfume.vendors ADD COLUMN IF NOT EXISTS exw_country text;
COMMENT ON COLUMN perfume.vendors.exw_country IS 'Country the vendor ships EXW from (DUBAI, PANAMA, NETHERLANDS, HONG KONG …); NULL = US vendor.';
-- The two origins the owner named whose vendors are certain (names as filed on the desk, 12-11 live read).
UPDATE perfume.vendors SET exw_country = 'DUBAI'  WHERE name = 'JIZAN (Dubai export)' AND exw_country IS NULL;
UPDATE perfume.vendors SET exw_country = 'PANAMA' WHERE name = 'United Perfumes Panama (Export)' AND exw_country IS NULL;
