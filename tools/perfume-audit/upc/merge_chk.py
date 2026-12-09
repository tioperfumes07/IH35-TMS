import pickle,collections,re
exec(open('verify.py').read().split('res=[]')[0])
from rapidfuzz import fuzz
res=pickle.load(open('res.pkl','rb'))
by=collections.defaultdict(lambda:collections.defaultdict(list))
for r in res:
    li=r.get('live_item')
    if li and r['line_upcs']:
        for u in r['line_upcs']: by[li][u.zfill(14)].append(r)
def nt(t):
    t=re.sub(r'\d+(\.\d+)?','',t.upper().replace("'",'')); t=re.sub(r'[^A-Z ]',' ',t)
    return ' '.join(w for w in t.split() if w not in STOPW)
flag={}
IB={x['Item']:x['Brand'] for x in items}
for it,G in by.items():
    if len(G)<2: continue
    bw=[w for w in nt(str(IB.get(it,''))).split() if w not in('AND','DE','LA','LE')]
    ab=({''.join(w[0] for w in bw)} if len(bw)>1 else set())|XAB.get(' '.join(bw),set())|set(bw)|{w[:5] for w in bw}|{'DG','D','G','CALKIN','CALVIN','KLEIN'}
    rmb=lambda t:' '.join(w for w in t.split() if w not in ab)
    P=[]
    for u,rs in G.items():
        sz=collections.Counter(ml(r['desc']) for r in rs if ml(r['desc'])).most_common(1)
        cc=collections.Counter(conc(r['desc']) for r in rs if conc(r['desc'])).most_common(1)
        ts=collections.Counter(tester(r['desc']) for r in rs).most_common(1)[0][0]
        P.append((u,sz[0][0] if sz else None,cc[0][0] if cc else None,ts,rmb(nt(rs[0]['desc'])),rs))
    why=set()
    for i in range(len(P)):
        for j in range(i+1,len(P)):
            a,b=P[i],P[j]
            if a[1] and b[1] and abs(a[1]-b[1])>max(3,0.08*max(a[1],b[1])) and not isset(a[5][0]['desc']): why.add(f'sizes {a[1]:g} vs {b[1]:g}')
            if a[2] and b[2] and a[2]!=b[2]: why.add(f'types {a[2]} vs {b[2]}')
            if a[3]!=b[3]: why.add('tester vs regular')
            if a[4] and b[4] and fuzz.token_set_ratio(a[4],b[4])<60: why.add('names differ')
    if why: flag[it]=(sorted(why),P)
print('items holding UPCs of different products',len(flag))
c=collections.Counter(w.split(' ')[0] for v in flag.values() for w in v[0]); print(c)
import random; random.seed(2)
for it in random.sample(list(flag),15):
    w,P=flag[it]; print(it[:60],w)
    for p in P[:4]: print('     ',p[0],p[1],p[2],'T' if p[3] else '',p[5][0]['vendor'][:10],p[5][0]['desc'][:60])
pickle.dump(flag,open('mergeflag.pkl','wb'))
