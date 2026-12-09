import pickle,re,collections
from rapidfuzz import fuzz
V=pickle.load(open('../ag/V.pkl','rb'))
VEN={v['id']:v for v in V['all']['vendors']}
items=pickle.load(open('items.pkl','rb'))
def nb(s): 
    s=re.sub(r'^[-\s]+','',str(s or '').upper()); s=s.replace('&',' AND ').replace('.',' ')
    return re.sub(r'\s+',' ',s).strip()
STOP=set('HOMBRE DAMA MAN WOMAN MEN WOMEN TESTER TST T W M WT MT U UT S WS MS SP SPRAY EDT EDP PARFUM EAU DE TOILETTE ML NEW THE FOR POUR OZ BY NS WOMAN NP L'.split())
DIST={'ULTRA','INTENSE','ELIXIR','ABSOLUTE','NOIR','GOLD','PRIVE','EXTREME','BLUE','SPORT','NIGHT','RED','BLACK','PLATINUM','ROSE','LEGEND','REFILL','INTENSO','EXTRAIT','PROFUMO','PROFONDO','DEEP','SILVER','PINK','WHITE','GREEN','AQUA','FRESH','BLOOM','SECRET','PURE','ROUGE','LIGHT','LEATHER','OUD','ABSOLU','LE','CLUB','ICE','WILD'}
def toks(s,brand=''):
    s=str(s).upper().replace('D&G','DG').replace('&',' ')
    s=re.sub(r'\d+(\.\d+)?\s*(ML|OZ)','',s); s=re.sub(r'[^A-Z0-9 ]',' ',s)
    bt=set(nb(brand).split())
    return [w for w in s.split() if w not in STOP and w not in bt and not w.isdigit()]
rows=[]
for r in V['all']['rows']:
    pr=[]
    for k,v in r.items():
        m=re.match(r'([vs]):([0-9a-f-]{36}):price$',k)
        if m and v not in (None,'None',''):
            vd=VEN.get(m.group(2)); pr.append((vd['short_name'] if vd else m.group(2)[:8], vd['kind'] if vd else '?', int(v)/100))
    if not pr: continue
    upcs=[u.strip() for u in str(r.get('upcs') or r.get('upc') or '').replace(';',',').split(',') if u.strip() and u.strip()!='None']
    nm=str(r['name'] or '')
    tester='TESTER' in str(r.get('flags') or '').upper() or 'TESTER' in nm.upper() or str(r['category']).startswith('Tester')
    st=str(r['category']).startswith('Set') or ' SET' in (' '+nm.upper())
    sz=r['size_ml'] if r['size_ml'] not in (None,'None') else None
    rows.append(dict(id=r['id'],upcs=upcs,brand=nb(r['brand']),name=nm,line=str(r.get('line_text') or '')[:160],size=float(sz) if sz else None,conc=r['conc'],gender=r.get('gender'),tester=tester,set=st,prices=pr,tk=toks(nm,r['brand'])))
byupc=collections.defaultdict(list)
for x in rows:
    for u in x['upcs']: byupc[u.lstrip('0')].append(x)
bybrand=collections.defaultdict(list)
for x in rows: bybrand[x['brand'].split(' ')[0] if x['brand'] else ''].append(x)
print('vendor rows with prices',len(rows),'upcs',len(byupc))
BM=collections.defaultdict(collections.Counter)
for it,d in items.items():
    for b in d['barcodes']:
        for x in byupc.get(b.lstrip('0'),[]):
            if x['brand']: BM[nb(d['brand'])][x['brand']]+=1
BRAND={k:c.most_common(1)[0][0] for k,c in BM.items() if c}
def fullbrand(d): return BRAND.get(nb(d['brand']),nb(d['brand']))
def abbr(b): 
    w=[x for x in re.sub(r"[^A-Z ]","",b).split() if x not in('AND','DE','LA','LE')]
    a=''.join(x[0] for x in w) if len(w)>1 else ''
    return {a}|XAB.get(b,set())
XAB={'MONTBLANC':{'MB'},'GIORGIO ARMANI':{'EA','ARMANI','GA','EMPORIO'},'DOLCE AND GABBANA':{'DG','D','G'},'JEAN PAUL GAULTIER':{'JPG'},'YVES SAINT LAURENT':{'YSL'},'CAROLINA HERRERA':{'CH'},'PACO RABANNE':{'PR','RABANNE'},'SALVATORE FERRAGAMO':{'FERRAGAMO','SF'},'VICTORIAS SECRET':{'VS','VICTORIA','SECRET'},'HUGO BOSS':{'BOSS','HB','HUGO'},'TOMMY HILFIGER':{'TOMMY','TH'},'ISSEY MIYAKE':{'IM','ISSEY'},'JIMMY CHOO':{'JC'},'MICHAEL KORS':{'MK'},'LACOSTE':{'L'},'AZZARO':{'AZ'},'ANTONIO BANDERAS':{'AB','BANDERAS'}}

GM={'Women':'W','Men':'M','Unisex':'U'}
def namematch(d):
    b=fullbrand(d)
    if not b: return None
    cand=bybrand.get(b.split(' ')[0],[])
    ab=abbr(b)
    t=[w for w in toks(d['desc'],b) if w not in ab and w not in('COLLECTION','EAU')]; ts=set(t)
    if not ts: return None
    best=None
    for x in cand:
        if x['tester']!=(d['kind']=='Tester') or x['set']!=(d['kind']=='Set'): continue
        if d['size'] and x['size'] and (abs(d['size']-x['size'])>5 or (min(d['size'],x['size'])<20 and d['size']!=x['size'])): continue
        if d['size'] and not x['size'] and d['kind']!='Set': continue
        if d['gender'] and x['gender'] in ('W','M') and d['gender'] in('W','M') and x['gender']!=d['gender']: continue
        if d['type'] in('EDP','EDT','Parfum') and x['conc'] in('EDP','EDT','PARFUM') and d['type'].upper()!=x['conc']: continue
        xt=[w for w in x['tk'] if w not in ab and w not in('COLLECTION','EAU')]; xs=set(xt)
        if (xs-ts)&DIST or (ts-xs)&DIST: continue
        GEN={'MEN','HER','HIM','FEMME','HOMME','MAN','WOMAN','SPR','NEW','FOR','THE','LE','LA','POUR','MALE','FEMALE','UNBOX','UNBOXED','NO','BOX','CAP','WITHOUT','W','O','B0X','NC','WO'}
        ex=xs-ts-GEN; eh=ts-xs-GEN
        if not xs and not ts: sc=86
        elif not ex and not eh and (xs or ts): sc=100
        else:
            sc=fuzz.token_set_ratio(' '.join(t),' '.join(xt))*0.5+fuzz.token_sort_ratio(' '.join(t),' '.join(xt))*0.5
            EDN={'RE','COLL','EDITION','PH','NEW','EDIZIONE','REFORMULATED'}
            sc=93 if (ex|eh)<=EDN else 0
        if not best or sc>best[0]: best=(sc,x)
    if best and best[0]>=85: return best
    return None
res={}
for it,d in items.items():
    if not(d['q008'] or d['lines008']): continue
    hit=[]; how=''
    for b in d['barcodes']:
        hit+=byupc.get(b.lstrip('0'),[])
    if hit: how='UPC'
    else:
        m=namematch(d)
        if m: hit=[m[1]]; how='NAME %d'%m[0]
    res[it]=(how,hit)
pickle.dump(BRAND,open('brandmap.pkl','wb'))
pickle.dump((res,rows),open('vmatch.pkl','wb'))
c=collections.Counter(h.split(' ')[0] if h else 'NONE' for h,_ in res.values()); print(c)
k=collections.Counter((items[i]['kind'],h.split(' ')[0] if h else 'NONE') for i,(h,_) in res.items()); print(sorted(k.items()))
