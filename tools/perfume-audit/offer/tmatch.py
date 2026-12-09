import pickle, openpyxl, re, collections
from rapidfuzz import fuzz, process
D=pickle.load(open('data.pkl','rb')); oh=D['oh']
STOP={'TESTER','MAN','WOMAN','MEN','WOMEN','HOMBRE','DAMA','SP','SPRAY','VAPO','T','WT','MT','UT','FOR','THE','DE','BY','EAU','DE'}
def norm(s):
    s=s.upper().replace('EAU DE PARFUM','EDP').replace('EAU DE TOILETTE','EDT')
    s=re.sub(r'[^A-Z0-9 ]',' ',s)
    return ' '.join(w for w in s.split() if w not in STOP)
def ml(s):
    m=re.search(r'(\d+(?:\.\d+)?)\s*ML',s.upper()); return float(m.group(1)) if m else None
hk=[(i,o) for i,o in oh.items() if 'TESTER' in o['cat']]
byb=collections.defaultdict(list)
for i,o in hk: byb[o['brand'][:4]].append((i,o,norm(o['name']),ml(o['name'])))
def match(brand,desc,size):
    cands=byb.get(str(brand or '').upper().replace(' ','')[:4],[])
    if not cands: cands=[c for v in byb.values() for c in v]
    s=size if isinstance(size,(int,float)) else ml(desc)
    cands=[c for c in cands if c[3] is None or s is None or abs(c[3]-s)<=5]
    if not cands: return None
    best=max(cands,key=lambda c:(fuzz.token_sort_ratio(norm(desc),c[2]),c[1]['qty']))
    sc=fuzz.token_sort_ratio(norm(desc),best[2])
    return (best,sc) if sc>=90 else None
