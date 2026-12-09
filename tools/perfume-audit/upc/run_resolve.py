import pickle,collections,sys,time
sys.path.insert(0,'.')
from resolver import *
res=pickle.load(open('res_final.pkl','rb'))
LAR=('La Esperanza','Sonia','Broadway')
out=[]; t=time.time()
for r in res:
    if not (r['vendor'].startswith(LAR) or r['verdict'][0] in '3456'): continue
    if r['verdict'].startswith('3 LINK OK'): pass
    x=resolve(r['desc'],r['brand_read'] or '',r['vendor'])
    cur=r.get('live_item') or r['item'] or ''
    best=(x.get('best') or {}).get('item')
    candn=[c['item'] for c in x['cands']]
    if best and (best==cur or (x['state'].startswith('RESOLVED — TWIN') and cur in candn)): o='AGREE'
    elif best: o='RELINK'
    elif (x['state'].startswith('AMBIG') or x['state'].startswith('PARTIAL')) and cur in candn: o='CURRENT IS ONE OF CANDIDATES' if x['state'].startswith('AMBIG') else 'PARTIAL — CURRENT'
    else: o=x['state']
    r['res']=dict(outcome=o,state=x['state'],best=best,cands=candn[:6],assum=x.get('assum') or [])
    out.append(r)
print(len(out),time.time()-t)
pickle.dump(res,open('res_final.pkl','wb'))
C=collections.Counter((r['vendor'] if r['vendor'].startswith(LAR) else 'OTHERS '+r['verdict'][:2].strip(), r['res']['outcome'].split(' (')[0]) for r in out)
for k in sorted(C): print(C[k],k)
