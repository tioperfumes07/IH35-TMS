import json,math,sys,collections
sys.path.insert(0,'.')
from textcheck import tester
res=json.load(open('step1.json'))
def tier(p): return 0.5 if p<20 else 0.75 if p<40 else 1.0
def up25(x): return math.ceil(round(x*4,6))/4
SAME_OVERRIDE={'OLYMPEA FLORA EDP 80ML WOMAN','OLYMPEA SOLAR EDP 80ML WOMAN','SABRINA CARPENTER - CARAMEL EDP 75ML WOMAN','TOUS L\'EAU EDP 90ML WOMAN','TOMMY HILFIGER - GIRL FOREVER EDT 100ML WOMAN','TOMMY HILFIGER - GIRL FOREVER EDT 100ML TESTER'}
UNSURE={'ARMAF CLUB DE NUIT INTENSE OVERDOSE EDP 100ML MAN'}
import re
REVIEW_ONLY={'FERRAGAMO EDT 100ML MAN','EMPORIO CLASSIC SHE EDP 100ML MV 24 WOMAN'}
out=[]
for r in res:
  cash,credit=r['cash'],r['credit']
  if cash is None: out.append(dict(r,new_cash=cash,new_credit=credit,why=[],flags=[])); continue
  why=[];flags=[]
  nc=cash
  # 1 HK Price 10 wrong match
  if r['desc'].startswith('GUESS BELLA VITA EDP 100ML WOMAN'):
    nc=r['cash_before']; why.append(f"Cash had been lowered to HK Price 10 ${cash:.2f}, but that HK barcode is GUESS BELLA VITA FRAGRANCE MIST 250ML (a different product) — back to ${nc:.2f}")
  # verified comps
  comps=[]
  for k,nm in [('esp','La Esperanza'),('sonia','Sonia'),('bway','Broadway')]:
    for x in r['ver'][k]['ok']:
      p=x['price']
      if not p: continue
      if p<0.5*nc or p>2.5*nc: flags.append(f"{nm} line '{x['desc']}' ${p:.2f} ignored — price too far from ours, wrong link in the app"); continue
      comps.append((p,nm,x['desc']))
  istest=tester(r['desc'])
  noline=[]
  for k,nm in [('esp','La Esperanza'),('sonia','Sonia'),('bway','Broadway')]:
    u=r['used'][k]
    if u is None: continue
    okp=[x['price'] for x in r['ver'][k]['ok']]; badl=[x for x in r['ver'][k]['bad'] if abs((x['price'] or 0)-u)<0.005]
    if any(abs((p or 0)-u)<0.005 for p in okp): continue
    if badl and (r['desc'] in SAME_OVERRIDE or r['desc'].startswith('MJ DAISY WILD')):
      L2=(u,nm,badl[0]['desc']); comps.append(L2); continue
    if badl and r['desc'] in UNSURE: noline.append(f"{nm} ${u:.2f} ('{badl[0]['desc']}' — same item not certain)"); continue
    if badl: why.append(f"12-07 list compared you with {nm} ${u:.2f} = '{badl[0]['desc']}' — NOT the same item ({badl[0]['why']}); comparison removed")
    else: noline.append(f"{nm} ${u:.2f}")
  L=min(comps) if comps else None
  if noline: flags.append('Laredo price used on 12-07 not on the current competitor list (cannot re-verify): '+', '.join(noline))
  cost=r['hk_cost'] or 0
  lim=lambda t: bool(re.search(r'\bLTD\b|\bLT ED\b|LIMITED|\bRE\s?\d{2}\b|\bCOLL\s?\d{2}',t.upper()))
  if L and lim(r['desc']) and not lim(L[2]) and L[0]<nc-0.004 and not r['used'].get({'La Esperanza':'esp','Sonia':'sonia','Broadway':'bway'}[L[1]]):
    flags.append(f"{L[1]} '{L[2]}' ${L[0]:.2f} looks like the regular bottle, yours is a limited / year edition — not applied"); L=None
  if L and r['desc'] not in REVIEW_ONLY:
    p,nm,d=L
    if istest:
      tgt=math.floor(p*0.9*100+1e-9)/100
      if nc>tgt+0.004: why.append(f"Tester: {nm} sells it at ${p:.2f} ('{d}') — 10% under = ${tgt:.2f}"); nc=tgt
    elif p<nc-0.004:
      floor=up25(cost) if cost else 0
      t=max(p,floor)
      if t<nc-0.004:
        why.append(f"{nm} sells the same item at ${p:.2f} ('{d}') — cash matched"+(f" (not below your avg cost, rounded up: ${floor:.2f})" if t>p else '')); nc=t
      else: flags.append(f"{nm} ${p:.2f} is lower but your avg cost is ${cost:.2f} — kept ${nc:.2f}")
  elif L and r['desc'] in REVIEW_ONLY: flags.append(f"Check: {L[1]} '{L[2]}' ${L[0]:.2f} — not applied, match not certain")
  # credit
  if nc<cash-0.004: ncr=nc
  elif noline and not why: ncr=credit
  elif L and nc < L[0]-0.004: ncr=round(nc+tier(nc),2)
  else: ncr=nc
  flags+= [x+' — now counted' for x in r.get('dup_links',[])]
  out.append(dict(r,new_cash=round(nc,2),new_credit=round(ncr,2),why=why,flags=flags))
ch=[o for o in out if o['cash'] is not None and (abs(o['new_cash']-o['cash'])>0.004 or abs(o['new_credit']-o['credit'])>0.004)]
print('cash changed',sum(abs(o['new_cash']-o['cash'])>0.004 for o in ch),'credit changed',sum(abs(o['new_credit']-o['credit'])>0.004 for o in ch))
c=collections.Counter()
for o in ch:
  d=('cash' if abs(o['new_cash']-o['cash'])>0.004 else '')+('credit' if abs(o['new_credit']-o['credit'])>0.004 else '')
  c[d]+=1
print(c)
for o in ch[:80]: print(f"{o['desc'][:44]:44} cash {o['cash']}->{o['new_cash']} credit {o['credit']}->{o['new_credit']} | {'; '.join(o['why'])[:120]}")
json.dump(out,open('step2.json','w'),default=str)
print('flags',sum(1 for o in out if o['flags']))
