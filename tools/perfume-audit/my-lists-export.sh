#!/bin/zsh
# Read-only export for my-lists-line-test.ts (owner 12-10 08:41 CT). Writes into $1.
set -e
D=${1:-$HOME/Downloads/_claude-work/mylists}; mkdir -p $D
U="$(cat ~/.config/ih35/neon-prod-readonly.url)"
q() { psql "$U" -qAt -c "BEGIN READ ONLY; SET LOCAL app.bypass_rls='lucia'; select coalesce(json_agg(t), '[]') from ($2) t; COMMIT;" > $D/$1; }
q items-all.json "SELECT id, brand, name, size_ml::text AS size_ml, conc, gender, flags, identity_key, display_name, merged_into_id FROM perfume.items"
q upcs.json "SELECT upc, item_id FROM perfume.item_upcs"
q brand_aliases.json "SELECT alias, brand FROM perfume.brand_aliases"
q rows_current.json "SELECT r.upc, r.item_id, v.kind AS vendor_kind FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id WHERE l.is_current AND l.voided_at IS NULL AND coalesce(r.upc,'') <> ''"
q my-lines.json "SELECT r.id, v.name AS list_name, l.imported_at::date AS list_date, l.is_current, r.row_no, r.upc, r.sku, r.brand, r.description, r.size_text, r.gender_override, CASE WHEN v.kind = 'inventory' THEN r.raw->>'4' END AS section, r.item_id, r.match_method AS how, r.price_cents FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id WHERE v.kind IN ('offer','inventory') AND l.voided_at IS NULL AND l.imported_at >= '2026-11-01' ORDER BY l.imported_at, r.row_no"
ls -la $D
# L.113 (owner 12-10 14:02 CT "continue"): every CURRENT vendor (buy) list line, for the same line test (my-lists-line-test.ts <dir> <out> vendor-lines.json).
q vendor-lines.json "SELECT r.id, v.name AS list_name, l.imported_at::date AS list_date, true AS is_current, r.row_no, r.upc, r.sku, r.brand, r.description, r.size_text, r.gender_override, NULL AS section, r.item_id, r.match_method AS how, r.price_cents FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id WHERE v.kind = 'buy' AND l.is_current AND l.voided_at IS NULL ORDER BY v.name, r.row_no"
