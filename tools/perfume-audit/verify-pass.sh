#!/bin/zsh
# One full verification pass of the perfume engines (Lead, 12-10). Read-only against production.
# Usage: zsh verify-pass.sh <pass-number>
set -u
N=$1
R=~/Downloads/_claude-work/verify
mkdir -p $R
OUT=$R/pass-$N.txt
: > $OUT
say() { echo "$*" | tee -a $OUT; }
cd ~/lead-1209
say "=== PASS $N · $(TZ=America/Chicago date '+%m-%d-%Y %H:%M:%S CT') · main $(git rev-parse --short HEAD)"
# 1. fresh read-only dump of production
(cd ~/Downloads/_claude-work/replaydata && zsh dump.sh >/dev/null 2>&1) && say "1 dump: ok ($(python3 -c "import json;print(len(json.load(open('$HOME/Downloads/_claude-work/replaydata/items.json'))),'items,',len(json.load(open('$HOME/Downloads/_claude-work/replaydata/rows_current.json'))),'current lines')"))"
# 2. unit tests (perfume)
T=$(NODE_ENV=test npx vitest run --config apps/backend/vitest.config.ts apps/backend/src/perfume 2>&1 | grep -E 'Tests ' | sed 's/\x1b\[[0-9;]*m//g' | tr -s ' ')
say "2 tests:$T"
# 3. type checks
say "3 tsc backend errors: $(npx tsc --noEmit -p apps/backend 2>&1 | grep -c 'error TS') · frontend errors: $(npx tsc --noEmit -p apps/frontend 2>&1 | grep -c 'error TS')"
# 4. gold replay (owner-approved lines)
say "4 gold (right|offered|not offered|wrong): $(npx -y tsx tools/perfume-audit/replay/gold-replay.ts ~/Downloads/_claude-work/replaydata 2>&1 | grep TOTAL)"
# 5. every current line replayed; compare with the previous pass
npx -y tsx tools/perfume-audit/replay/all-lines.ts ~/Downloads/_claude-work/replaydata $R/all-$N.json >/dev/null 2>&1
python3 - "$R" "$N" >> $OUT <<'EOF'
import json,sys,os
R,N=sys.argv[1],int(sys.argv[2])
B=json.load(open(f'{R}/all-{N}.json'))
hi=sum(1 for r in B if r['s']=='review' and (r['top_score'] or 0)>=0.95)
st={}
for r in B: st[r['s']]=st.get(r['s'],0)+1
line=f"5 all lines: {len(B)} · {st} · review offers at 95%+: {hi}"
p=f'{R}/all-{N-1}.json'
if N>1 and os.path.exists(p):
  A={r['id']:r for r in json.load(open(p))}
  ch=sum(1 for r in B if r['id'] in A and (A[r['id']]['i'],A[r['id']]['s'])!=(r['i'],r['s']))
  line+=f" · changed vs pass {N-1}: {ch}"
print(line)
EOF
tail -1 $OUT
# 6. production integrity (read-only SQL)
psql "$(cat ~/.config/ih35/neon-prod-readonly.url)" -At -F' ' -c "BEGIN READ ONLY; SET LOCAL app.bypass_rls='lucia';
select '6a current lines on a merged item:', count(*) from perfume.price_list_rows r join perfume.price_lists l on l.id=r.list_id and l.is_current and l.voided_at is null join perfume.items i on i.id=r.item_id where i.merged_into_id is not null;
select '6b UPCs held by a merged item:', count(*) from perfume.item_upcs u join perfume.items i on i.id=u.item_id where i.merged_into_id is not null;
select '6c live items with a duplicate identity key:', count(*) from (select identity_key from perfume.items where merged_into_id is null group by 1 having count(*)>1) x;
select '6d perfume items filed BODY by BLUSH/CREAM/POWDER with a fragrance type:', count(*) from perfume.items where merged_into_id is null and 'BODY'=any(flags) and not ('SET'=any(flags)) and conc in ('EDP','EDT','PARFUM','EXTRAIT','EDC') and name ~ '\\m(BLUSH|CREAM|POWDER)\\M' and name !~ '\\m(BODY|LOTION|SHOWER|GEL|BATH|DEO|DEODORANT|BALM|SOAP|SHAMPOO|HAIR|SCRUB|AFTER|SHAVE)\\M';
select '6e tester lines on a regular item (UPC links):', count(*) from perfume.price_list_rows r join perfume.price_lists l on l.id=r.list_id and l.is_current and l.voided_at is null join perfume.items i on i.id=r.item_id where r.match_method='upc' and r.description ~* '\\m(TESTER|TST)\\M' and not ('TESTER'=any(i.flags));
select '6f review lines waiting:', count(*) from perfume.price_list_rows r join perfume.price_lists l on l.id=r.list_id and l.is_current and l.voided_at is null where r.match_status='review';
COMMIT;" 2>&1 | grep '^6' | tee -a $OUT
# 7. live app answers
say "7 api: readyz $(curl -s -o /dev/null -w '%{http_code}' https://api.ih35dispatch.com/api/v1/healthz/readyz) · app $(curl -s -o /dev/null -w '%{http_code}' https://app.ih35dispatch.com/perfume)"
say "=== END PASS $N"
