import json,re,collections,openpyxl
A='../applists/'
def exp(k):
  ws=openpyxl.load_workbook(A+f'exp-{k}.xlsx',read_only=True,data_only=True)['List with brand']
  return [dict(row=r[0],desc=str(r[1]),price=r[4],item=r[7] or '',item_id=r[8]) for r in list(ws.iter_rows(values_only=True))[2:] if r and r[1]]
def parse(item):
  p=[x.strip() for x in item.split('·')]
  if len(p)<2: return None
  brand=p[0]; name=p[1]; size=None; conc=''; gender=''; flags=''
  for x in p[2:]:
    m=re.match(r'([\d.]+) ml',x)
    if m: size=float(m.group(1)); continue
    if x in ('EDT','EDP','PARFUM','EXTRAIT','EDC','MIST'): conc=x; continue
    if x in ('Men','Women','Unisex'): gender=x; continue
    flags=x
  nw=tuple(sorted(set(re.sub(r'[^A-Z0-9 ]',' ',name.upper()).split())-{'EDT','EDP'}))
  return dict(brand=brand.upper(),nw=nw,size=size,conc=conc,gender=gender,flags=flags)
def same(a,b):
  if not a or not b: return False
  if a['brand']!=b['brand'] or a['nw']!=b['nw']: return False
  if a['flags']!=b['flags']: return False
  if a['size'] and b['size'] and abs(a['size']-b['size'])/max(a['size'],b['size'])>0.12: return False
  if a['conc'] and b['conc'] and a['conc']!=b['conc']: return False
  if a['gender'] and b['gender'] and a['gender']!=b['gender'] and 'Unisex' not in (a['gender'],b['gender']): return False
  return True
comp={k:exp(k) for k in ['esp','sonia','bway']}
res=json.load(open('step2.json'))
byk=collections.defaultdict(list)
for k,L in comp.items():
  for l in L:
    p=parse(l['item'])
    if p: byk[(p['brand'],p['nw'])].append((k,l,p))
miss=[]
for r in res:
  if r['cash'] is None or not r['item']: continue
  me=parse(r['item'])
  if not me: continue
  for k,l,p in byk.get((me['brand'],me['nw']),[]):
    if l['item_id']==r['item_id'] or not l['price']: continue
    if same(me,p): miss.append(dict(my=r['desc'],my_item=r['item'],my_id=r['item_id'],cash=r['new_cash'],comp=k,line=l['desc'],price=l['price'],their_item=l['item'],their_id=l['item_id']))
print(len(miss),collections.Counter(m['comp'] for m in miss))
for m in miss[:80]: print(f"{m['my'][:38]:38} ${m['cash']} | {m['comp']} {m['line'][:32]:32} ${m['price']} | mine: {m['my_item'][:45]} | theirs: {m['their_item'][:45]}")
json.dump(miss,open('step4_dups.json','w'))
