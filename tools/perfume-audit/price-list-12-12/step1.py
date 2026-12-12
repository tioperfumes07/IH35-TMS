import openpyxl,json,collections,sys
sys.path.insert(0,'.')
from textcheck import check
A='../applists/'
def exp(k):
  ws=openpyxl.load_workbook(A+f'exp-{k}.xlsx',read_only=True,data_only=True)['List with brand']
  out=[]
  for r in list(ws.iter_rows(values_only=True))[2:]:
    if not r or r[1] is None: continue
    out.append(dict(row=r[0],desc=str(r[1]),upc=r[2],price=r[4],brand=r[5],match=r[6],item=r[7],item_id=r[8]))
  return out
mine=exp('mine'); comp={k:exp(k) for k in ['esp','sonia','bway']}
byitem={k:collections.defaultdict(list) for k in comp}
for k,L in comp.items():
  for l in L:
    if l['item_id']: byitem[k][l['item_id']].append(l)
P='../../../Desktop/HK-Price Lists/'
ws=openpyxl.load_workbook(P+'My lists and price reviews/12-07-2026-PRICE LIST - UPDATED.xlsx',read_only=True,data_only=True)['Comparison 12-07-2026']
rows=list(ws.iter_rows(values_only=True)); h=rows[0]; I={k:i for i,k in enumerate(h)}
cmp=[dict(zip(h,r)) for r in rows[1:] if r[I['Description']]]
ws=openpyxl.load_workbook(P+'Laredo competitor lists/12-03-2026-COMPARATIVO LAREDO - FINAL.xlsx',read_only=True,data_only=True)['Price List - Analysis']
rr=list(ws.iter_rows(values_only=True)); ah=rr[2]
ana=[dict(zip(ah,r)) for r in rr[3:] if r and r[1] and r[2]]
print(len(mine),len(cmp),len(ana))
# match mine export rows to comparison rows by order + description
def norm(s): return ' '.join(str(s or '').upper().split())
mi=collections.defaultdict(list)
for m in mine: mi[(norm(m['desc']))].append(m)
ai=collections.defaultdict(list)
for a in ana: ai[(str(a['UPC'] or ''),norm(a['Description']))].append(a)
ai2=collections.defaultdict(list)
for a in ana: ai2[norm(a['Description'])].append(a)
miss=0; out=[]
used=collections.Counter()
for c in cmp:
  d=norm(c['Description']); k=(d)
  cand=mi.get(k,[]); m=cand[used[k]] if used[k]<len(cand) else None; used[k]+=1
  a=(ai.get((str(c['UPC'] or ''),d)) or ai2.get(d) or [None])[0]
  if not m: miss+=1
  out.append(dict(c=c,m=m,a=a))
print('unmatched to app',miss, 'no analysis', sum(1 for o in out if not o['a']))
res=[]
for o in out:
  c,m,a=o['c'],o['m'],o['a']
  rec=dict(section=c['Section'],brand=c['Brand'],upc=c['UPC'],desc=c['Description'],qty=c['Qty 008 (12-07)'],cash=c['NEW CASH'],credit=c['NEW CREDIT'],cash_before=c['Cash before'],p10=c['HK Price 10'],hk_cost=c['HK cost 12-07'],hk_name=c['HK name'],hk_how=c['How matched'],
    used={'esp':c['La Esperanza'],'bway':c['Broadway'],'sonia':c['Omni (Sonia)']},
    a_how=(a or {}).get('How the price was set'),a_from=(a or {}).get('Price from'),a_before=(a or {}).get('My list price (before)'),a_vendor=(a or {}).get('Vendor matched'),a_lowv=(a or {}).get('Lowest vendor price'),a_cost=(a or {}).get('My avg cost'),a_used={'esp':(a or {}).get('La Esperanza'),'bway':(a or {}).get('Broadway'),'sonia':(a or {}).get('Sonia (Omni)')},
    item=(m or {}).get('item'),item_id=(m or {}).get('item_id'))
  ver={}
  for k in comp:
    lines=byitem[k].get(rec['item_id'],[]) if rec['item_id'] else []
    ok=[];bad=[]
    for l in lines:
      v,why=check(rec['desc'],l['desc'],rec['brand'])
      (ok if v=='OK' else bad).append(dict(desc=l['desc'],price=l['price'],why=why))
    ver[k]=dict(ok=ok,bad=bad)
  rec['ver']=ver
  res.append(rec)
json.dump(res,open('step1.json','w'),default=str)
# summary of used competitor prices vs verified
st=collections.Counter()
for r in res:
  for k in ['esp','bway','sonia']:
    u=r['used'][k]
    if u is None: continue
    okp=[x['price'] for x in r['ver'][k]['ok']]; badp=[x['price'] for x in r['ver'][k]['bad']]
    if any(abs((p or 0)-u)<0.005 for p in okp): st[k+' used=verified']+=1
    elif any(abs((p or 0)-u)<0.005 for p in badp): st[k+' used=WRONG line']+=1
    elif okp: st[k+' used≠verified (other price)']+=1
    else: st[k+' used, no line now']+=1
print(st)
