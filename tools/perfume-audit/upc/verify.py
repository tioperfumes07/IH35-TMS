import pickle,collections,re
from rapidfuzz import fuzz
def nb(s): return re.sub(r'[^A-Z0-9]','',re.sub(r'^[-\s]+','',str(s or '').upper()))
XAB={'MONTBLANC':{'MB','MONT','BLANC'},'GIORGIO ARMANI':{'EA','GA','EMPORIO'},'DOLCE GABBANA':{'DG','D','G','DOLCE','GABBANA'},'JEAN PAUL GAULTIER':{'JPG'},'YVES SAINT LAURENT':{'YSL'},'CAROLINA HERRERA':{'CH'},'PACO RABANNE':{'PR','PACO'},'SALVATORE FERRAGAMO':{'FERRAGAMO','SF','FBYF'},'VICTORIAS SECRET':{'VS','VICTORIA'},'HUGO BOSS':{'BOSS','HB'},'TOMMY HILFIGER':{'TOMMY','TH'},'ISSEY MIYAKE':{'IM','ISSEY'},'JIMMY CHOO':{'JC'},'MICHAEL KORS':{'MK'},'CALVIN KLEIN':{'CK'},'MARC JACOBS':{'MJ'},'RALPH LAUREN':{'RL','POLO'},'NARCISO RODRIGUEZ':{'NR'},'ELIZABETH ARDEN':{'EA','ARDEN'},'JENNIFER LOPEZ':{'JLO','JL'},'ROBERTO CAVALLI':{'ROB','RC'},'BANANA REPUBLIC':{'BR'},'DONNA KARAN':{'DKNY'},'ESTEE LAUDER':{'EL','ESTEE'},'GIVENCHY':{'GIV'},'VERSACE':{'VER'}}
STOPW=set('EDP EDT EDC PARFUM EAU DE TOILETTE COLOGNE SPRAY SP SPR ML OZ FOR MEN WOMEN MAN WOMAN HOMME FEMME POUR TESTER TST M W L U T THE BY NEW FL BOX NO CAP LI FREE SET PC PCS AND MINI VIAL UNBOX UNBOXED H B W/B'.split())
lines,items=pickle.load(open('parsed.pkl','rb'))
def gtin_ok(s):
    if not s.isdigit() or len(s) not in (8,12,13,14): return False
    d=[int(c) for c in s]; chk=d[-1]; body=d[:-1][::-1]
    t=sum(v*(3 if i%2==0 else 1) for i,v in enumerate(body))
    return (10-t%10)%10==chk
def norm(s): return s.zfill(14)
def fix(m):
    if gtin_ok(m): return m
    if 9<=len(m)<=11 and gtin_ok(m.zfill(12)): return m.zfill(12)
    return None
def upcs_in(s):
    out=[]; bad=[]
    for m in re.findall(r'(?<!\d)\d{8,14}(?!\d)',s or ''):
        f=fix(m)
        if f: out.append(f)
        elif len(m)>=11: bad.append(m)
    return out,bad
IT={}
dup=collections.Counter(x['Item'] for x in items)
for x in items:
    u=[v.strip() for v in str(x['UPCs'] or '').split(',') if v.strip()]
    x['_upcs']=[fix(v) for v in u if fix(v)]; x['_bad']=[v for v in u if not fix(v)]
    if dup[x['Item']]==1: IT[x['Item']]=x
def ml(s):
    s=s.upper(); c=[]
    for m in re.finditer(r'(\d+(?:[.,]\d+)?)\s*ML\b',s): c.append((m.start(),float(m.group(1).replace(',','.'))))
    for m in re.finditer(r'(\d*\.?\d+)\s*(?:FL\.?\s*)?OZ',s):
        v=float(m.group(1))
        if v<40: c.append((m.start(),round(v*29.5735,1)))
    return min(c)[1] if c else None
def tester(s): return bool(re.search(r'TESTER|\bTSTR?\b|\(T\)|\b[MWLU]T\)|\bTEST\b',s.upper()))
def isset(s):
    s=re.sub(r'\d+\s*PCS?\s*(BYBOX|BY BOX|/BOX|PER BOX)?','',s.upper()) if re.search(r'BYBOX|BY BOX|PCS ?/ ?BOX|PER BOX',s.upper()) else s.upper()
    return bool(re.search(r'\bSET\b|GIFT SET|\b\d\s*PCS?\b|\+\s*\d|\bTRIO\b|\bDUO\b|\bCOFFRET\b',s))
def gen(s):
    s=' '+s.upper()+' '
    w=bool(re.search(r'\(W\)|\(L\)|\bWOMEN\b|\bWOMAN\b|\bFEMME\b|\bFOR HER\b|\bLADIES\b|\bLADY\b|\bDONNA\b|\bMUJER\b|\bDAMA\b',s))
    m=bool(re.search(r'\(M\)|\bMEN\b|\bMAN\b|\bHOMME\b|\bFOR HIM\b|\bUOMO\b|\bHOMBRE\b',s))
    if w and not m: return 'W'
    if m and not w: return 'M'
    return None
def conc(s):
    s=s.upper()
    for k,v in [('EXTRAIT','PARFUM'),('ELIXIR',None),('EAU DE PARFUM','EDP'),('EDP','EDP'),('EAU DE TOILETTE','EDT'),('EDT','EDT'),('COLOGNE','EDC'),('EDC','EDC'),('PARFUM','PARFUM'),('PERFUME','PARFUM')]:
        if re.search(r'\b'+k+r'\b',s): return v
    return None
def ikind(x):
    p=str(x['Product type'] or ''); segs=' '.join(str(x['Item']).upper().split(' · ')[2:])
    if 'Tester' in p or re.search(r'\bTESTER\b',segs): return 'T'
    if 'Set' in p or re.search(r'\bSET\b',segs): return 'S'
    return 'R'
def strip(n): return re.sub(r'\s+',' ',re.sub(r'(?<!\d)\d{8,14}(?!\d)','',n)).replace(' · ',' · ').strip()
BYNAME=collections.defaultdict(list)
for x in items: BYNAME[strip(x['Item']).replace(' ·','·')].append(x)
BYUPC=collections.defaultdict(list)
for x in items:
    for u in x['_upcs']: BYUPC[u.zfill(14)].append(x)
res=[]
for l in lines:
    x=IT.get(l['item']) if l['item'] else None
    stale=False
    if l['item'] and x is None:
        nu=[fix(m) for m in re.findall(r'(?<!\d)\d{8,14}(?!\d)',l['item']) if fix(m)]
        c=BYNAME.get(strip(l['item']).replace(' ·','·'),[])
        if nu:
            c2=[y for y in c if {u.zfill(14) for u in y['_upcs']}&{u.zfill(14) for u in nu}]
            if not c2: c2=[y for u in nu for y in BYUPC.get(u.zfill(14),[])]
            c=c2
        if len({id(y) for y in c})==1: x=c[0]; stale=True
        elif len(c)>1:
            lu0,_=upcs_in(l['upc']+' '+l['desc'])
            c3=[y for y in c if {u.zfill(14) for u in y['_upcs']}&{u.zfill(14) for u in lu0}]
            if len(c3)==1: x=c3[0]; stale='dup'
    lu,lb=upcs_in(l['upc']+' '+l['desc'])
    if l['upc'] and not fix(l['upc']) and l['upc'] not in lb: lb.append(l['upc'])
    r=dict(l); r['line_upcs']=lu; r['line_bad']=lb; r['stale']=stale; r['live_item']=x['Item'] if x else ''
    if not l['item']: r['status']='NOT LINKED ('+str(l['match'])+')'; res.append(r); continue
    if x is None: r['status']='LINKED — linked item cannot be identified (stale/duplicate name)'; res.append(r); continue
    iu=x['_upcs']; r['item_upcs']=iu
    # attributes
    dis=[]
    a,b=ml(l['desc']),x['Size ml']
    if a and isinstance(b,(int,float)) and b and not (abs(a-b)<=max(3,0.06*b)): dis.append(f'size {a:g} vs {b:g}')
    segs=' '.join(str(x['Item']).upper().split(' · ')[2:]); loose=bool(re.search(r'GWP|BAG|POUCH|VARIOUS|MINI|BODY|VIAL|SAMPLE|DISPLAY|LOTION',segs+' '+l['desc'].upper()))
    iss=ikind(x)=='S' or isset(l['desc'])
    if iss: dis=[d for d in dis if not d.startswith('size')]
    lt=tester(l['desc']) or bool(re.search(r'\bU/?B\b|UNBOX|TCBX|\bUB\b',l['desc'].upper())) and ikind(x)=='T'; 
    if lt!=(ikind(x)=='T') and not (not lt and ikind(x)=='T' and False): 
        if lt or ikind(x)=='T': dis.append('tester' if lt else 'item is tester')
    ls=isset(l['desc'])
    if ls!=(ikind(x)=='S') and (ls or ikind(x)=='S') and not loose: dis.append('set' if ls else 'item is set')
    g=gen(l['desc']); ig=x['Gender']
    if g and ig in('M','W') and g!=ig: dis.append(f'gender {g} vs {ig}')
    c=conc(l['desc']); ic=str(x['EDT / EDP / Parfum'] or '').replace('EXTRAIT','PARFUM')
    if c and ic in('EDP','EDT','PARFUM','EDC') and c!=ic: dis.append(f'type {c} vs {ic}')
    r['dis']=dis
    chk=[]
    if a and isinstance(b,(int,float)) and b: chk.append('size')
    if c and ic: chk.append('type')
    if g and ig in ('M','W','U'): chk.append('gender')
    chk.append('tester/set')
    r['checked']=chk
    def nt(t): 
        t=re.sub(r'\d+(\.\d+)?','',str(t).upper().replace('&',' ').replace("'",'').replace('’','')); t=re.sub(r'[^A-Z ]',' ',t)
        return ' '.join(w for w in t.split() if w not in STOPW and len(w)>1)
    ib=set(nt(x['Brand']).split()); bw=[w for w in nt(x['Brand']).split() if w not in('AND','DE','LA','LE')]
    ab=({''.join(w[0] for w in bw)} if len(bw)>1 else set())|XAB.get(' '.join(bw),set())|ib|{w[:5] for w in bw}
    rm=lambda t:' '.join(w for w in t.split() if w not in ab)
    sg=str(x['Item']).split(' · ')
    segs0=[sg[1]] if len(sg)>1 and nb(sg[0])==nb(x['Brand']) else [sg[0]]
    vn=rm(nt(l['desc'])); inm=rm(nt(' '.join(segs0)))
    r['name_score']=None if (not vn or not inm) else round(fuzz.token_set_ratio(vn,inm))
    if lu and iu:
        hit={norm(u) for u in lu}&{norm(u) for u in iu}
        r['status']='UPC CONFIRMED' if hit else 'UPC CONFLICT — vendor UPC not on item'
    elif lu and not iu: r['status']='ITEM HAS NO UPC — vendor gives one'
    else: r['status']='NAME LINK (no UPC on vendor line)' if len(chk)>=3 else 'NAME LINK — too little in vendor line to check'
    if r['status'].startswith('NAME LINK') and r['name_score'] is not None and r['name_score']<75: r['status']='NAME LINK — NAME DIFFERS, CHECK'
    if r['status']!='UPC CONFIRMED' and dis: r['status']+=' + ATTRIBUTES DISAGREE'
    elif r['status']=='UPC CONFIRMED' and dis: r['status']='UPC CONFIRMED — but item attributes disagree'
    res.append(r)
pickle.dump(res,open('res.pkl','wb'))
C=collections.Counter(r['status'] for r in res)
for k,v in C.most_common(): print(v,k)
print('vendor lines with invalid UPC',sum(1 for r in res if r['line_bad']))
print('items with invalid UPC',sum(1 for x in items if x['_bad']))
