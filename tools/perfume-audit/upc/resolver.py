"""Line -> item resolver. Deterministic, evidence-based. Used to verify/fix every vendor line link.
Rules (owner-stated): 100 ml == 105/120 ml bottle, never 60/30; refill != regular; RE/COLL/LTD year editions separate;
unboxed counts as tester; Sonia lines are usually the regular full size; most reliable sources PCA + MTZ (PPW for ARMAF); HAZ least."""
import re,collections,pickle
from rapidfuzz import fuzz
lines,items=pickle.load(open('parsed.pkl','rb')); car=pickle.load(open('carriers.pkl','rb'))
def nbrand(s): return re.sub(r'[^A-Z0-9]','',re.sub(r'^[-\s]+','',str(s or '').upper()).replace('&','AND'))
GEN_W=r'\(W\)|\(L\)|\bWOMEN\b|\bWOMAN\b|\bFEMME\b|\bFOR HER\b|\bLADIES\b|\bLADY\b|\bDONNA\b|\bMUJER\b|\bDAMA\b|\bD\.|\bW\b|\bL\b|\bHER\b'
GEN_M=r'\(M\)|\bMEN\b|\bMAN\b|\bHOMME\b|\bFOR HIM\b|\bUOMO\b|\bHOMBRE\b|\bH\.|\bM\b|\bHIM\b|\bCABALLERO\b'
def gender(s):
    s=' '+s.upper()+' '; w=bool(re.search(GEN_W,s)); m=bool(re.search(GEN_M,s))
    return 'W' if w and not m else 'M' if m and not w else None
OZ={0.17:5,0.25:7.5,0.33:10,0.34:10,0.5:15,0.68:20,1.0:30,1.3:40,1.35:40,1.6:50,1.7:50,2.0:60,2.5:75,2.7:80,3.0:90,3.3:100,3.38:100,3.4:100,3.5:100,3.6:105,4.0:120,4.2:125,5.0:150,6.0:180,6.7:200,6.8:200,8.0:236,8.4:250,10.0:300}
def size(s):
    s=s.upper(); c=[]
    for m in re.finditer(r'(\d+(?:[.,]\d+)?)\s*ML\b',s): c.append((m.start(),float(m.group(1).replace(',','.'))))
    for m in re.finditer(r'(\d*\.?\d+)\s*(?:FL\.?\s*)?OZ',s):
        v=float(m.group(1))
        if v<40: c.append((m.start(),OZ.get(round(v,2),round(v*29.5735))))
    if not c:  # Esperanza/MTZ style bare "3.4" "6.8"
        m=re.search(r'(?<![\d.])(0?\.\d{1,2}|[1-9]\.\d{1,2})(?![\d.])',s)
        if m: v=float(m.group(1)); c.append((m.start(),OZ.get(round(v,2),round(v*29.5735))))
    return min(c)[1] if c else None
def same_size(a,b):
    if a is None or b is None: return True
    if abs(a-b)<=max(3,0.06*max(a,b)): return True
    if {round(a),round(b)}<= {100,105,120,125} and 100 in {round(a),round(b)} and max(a,b)<=125: return True
    return False
CONC=[('LE PARFUM','LEPARFUM'),('EXTRAIT','EXTRAIT'),('ELIXIR','ELIXIR'),('ABSOLU','ABSOLU'),('INTENSE','INTENSE'),('EAU DE PARFUM','EDP'),('EDP','EDP'),('PROFUMO','PROFUMO'),('PARFUM','PARFUM'),('PERFUM','PARFUM'),('EAU DE TOILETTE','EDT'),('EDT','EDT'),('COLOGNE','EDC'),('EDC','EDC'),('B/M','MIST'),('BODY MIST','MIST'),('MIST','MIST')]
def conc(s):
    s=' '+s.upper()+' '
    for k,v in CONC:
        if re.search(r'(?<![A-Z])'+re.escape(k)+r'(?![A-Z])',s): return v
def flags(s):
    u=s.upper()
    t=bool(re.search(r'TESTER|\bTSTR?\b|\(T\)|\b[MWLU]T\)|\bTEST\b|UNBOX|\bU/?B\b|TCBX|NO BOX|W/O BOX',u))
    st=bool(re.search(r'\bSET\b|GIFT SET|\b\d\s*PC|\b\d\s*PZ|\bPZS?\b|\+\s*\d|\bTRIO\b|\bDUO\b|COFFRET|COFRFRET|CANISTER|\d\s*X\s*\d',re.sub(r'\d+\s*PCS?\s*(BYBOX|BY BOX)','',u)))
    mini=bool(re.search(r'\bMINI\b|\bVIAL\b|\bSAMPLE\b|\bMINIATURE\b',u))
    refill=bool(re.search(r'REFILL\b|\bRFL\b|RECHARGE',u))
    body=bool(re.search(r'B/M|BODY|LOTION|SHOWER|DEO\b|DEODORANT|B/S|S/G|A/S|AFTER ?SHAVE|HAIR',u)) and not st
    return dict(tester=t,set=st,mini=mini,refill=refill,body=body)
STOP=set('PACK WT MT UT NP UB BYBOX UPC EDITION MIST LOTION BODY AFTER SHAVE ROLL ON DEO DEODORANT SHOWER GEL STICK REFILL RFL REFILLABLE RECHARGEABLE EDP EDT EDC PARFUM PERFUM EAU DE TOILETTE PARFUME COLOGNE SPRAY SP SPR VAPO ML OZ FOR MEN WOMEN MAN WOMAN HOMME FEMME POUR TESTER TST THE BY FL BOX NO CAP LI SET PC PCS PZ PZS AND MINI VIAL UNBOX UNBOXED H B D W M L U T S NS WITH OF SPLASH NATURAL VAPORISATEUR GIFT CLEAN USA UAE FRANCE ITALY SPAIN NEW PACK HOMBRE DAMA CABALLERO MUJER TRAVEL BOTTLE CAJA'.split())
SYN={'LEYENDA':'LEGEND','PERFUM':'PARFUM','ELIX':'ELIXIR','INT':'INTENSE','INTENS':'INTENSE','BLANK':'BLANC','NUIT':'NUIT','BOMBA':'BOMBA','1':'ONE','ONE':'ONE','MILLION':'MILLION'}
BRAND_ABBR={'MONTBLANC':{'MB','MONT','BLANC'},'GIORGIOARMANI':{'GA','ARMANI','GIORGIO'},'EMPORIOARMANI':{'EA','EMPORIO','ARMANI'},'DOLCEANDGABBANA':{'DG','D','G','DOLCE','GABBANA','GABANA'},'JEANPAULGAULTIER':{'JPG','JEAN','PAUL','GAULTIER'},'YVESSAINTLAURENT':{'YSL','YVES','SAINT','LAURENT'},'CAROLINAHERRERA':{'CH','CAROLINA','HERRERA'},'PACORABANNE':{'PR','PACO','RABANNE','RABANE'},'SALVATOREFERRAGAMO':{'SF','FERRAGAMO','SALVATORE','SAL'},'VICTORIASSECRET':{'VS','VICTORIA','SECRET','VICTORIAS'},'HUGOBOSS':{'HB','HUGO','BOSS'},'TOMMYHILFIGER':{'TH','TOMMY','HILFIGER'},'ISSEYMIYAKE':{'IM','ISSEY','MIYAKE'},'JIMMYCHOO':{'JC','CHOO','JIMMY','J'},'MICHAELKORS':{'MK','MICHAEL','KORS','MKORS'},'CALVINKLEIN':{'CK','CALVIN','KLEIN'},'MARCJACOBS':{'MJ','MARC','JACOBS'},'RALPHLAUREN':{'RL','RALPH','LAUREN'},'NARCISORODRIGUEZ':{'NR','NARCISO','RODRIGUEZ'},'ELIZABETHARDEN':{'EA','ELIZABETH','ARDEN'},'JENNIFERLOPEZ':{'JLO','JL','JENNIFER','LOPEZ'},'ROBERTOCAVALLI':{'RC','ROB','ROBERTO','CAVALLI'},'BANANAREPUBLIC':{'BR','BANANA','REPUBLIC'},'DONNAKARAN':{'DKNY','DONNA','KARAN'},'ESTEELAUDER':{'EL','ESTEE','LAUDER'},'ARIANAGRANDE':{'AG','ARIANA','GRANDE','A'},'PARISHILTON':{'PH','PARIS','HILTON','HIL'},'VIKTORANDROLF':{'VR','V','ROLF','VIKTOR','VANDROLF'},'MAISONALHAMBRA':{'ALHAMBRA','HAMBRA','AL','MAISON'},'ALHAMBRA':{'ALHAMBRA','HAMBRA','AL','MAISON'},'BHARARA':{'BHARARA','BAHARARA'},'PERRYELLIS':{'PE','PERRY','ELLIS'},'BVLGARI':{'BVLGARI','BULGARI','BVLGAR'},'MOSCHINO':{'MOS','MOSCHINO','MSH'},'AHMEDALMAGHRIBI':{'AHMED','AL','MAGHRIBI'},'LATTAFA':{'LATTAFA'},'ARMAF':{'ARMAF'},'AZZARO':{'AZZARO'},'GUESS':{'GUESS'},'TOUS':{'TOUS'}}
def btoks(b):
    nb=nbrand(b); w=re.sub(r'[^A-Z ]',' ',str(b).upper().replace('&',' ')).split()
    return set(w)|BRAND_ABBR.get(nb,set())|({''.join(x[0] for x in w if x not in('AND','DE','LA'))} if len(w)>1 else set())
NOISE=r'\((?:[^)]*(?:FREE|DAMAGE|ONLY|PACK|S/R|H/B|DF|CAP|BOX|LI|US|NP|NS|T/B|W/B|S\.C|SLEEVE|TAG|CLEAN|UAE|USA|FRANCE|SPAIN|ITALY)[^)]*)\)'
def clean(s):
    u=s.upper().replace("'",'').replace('’','')
    u=re.sub(r'\(\d{5,}\)\s*-.*$','',u)          # MTZ "(129916) - Italy - 18pcs ByBox"
    u=re.sub(r'\s-\s*\d{3,}\s*$','',u)             # PPW "- 33780"
    u=re.sub(NOISE,' ',u)
    u=re.sub(r'\bI0\d{5,}\b',' ',u)
    u=re.sub(r'(\d)(EDT|EDP|EDC|ML|OZ|PC)',r'\1 \2',u)
    u=re.sub(r'\bB/?MIST\b',' MIST ',u)
    return u
def toks(s,brand):
    u=clean(s).replace('&',' ')
    u=re.sub(r"\b(?:RE|COLL|XM|LE|ED|EDITION|HD|R)\s*'?(?:20)?(2[2-9])\b",lambda m:' Y20'+m.group(1)+' ',u)
    u=re.sub(r"\b(20(?:2[2-9]))\b",lambda m:' Y'+m.group(1)+' ',u)
    u=re.sub(r'\d*\.\d+',' ',u)
    u=re.sub(r'\(\d+\)','',u); u=re.sub(r'\d+(\.\d+)?\s*(ML|OZ|PCS?|PZS?)','',u)
    u=re.sub(r'[^A-Z0-9 ]',' ',u)
    bt=btoks(brand); out=[]
    for w in u.split():
        if w in STOP or w in bt or (w.isdigit() and len(w)>3): continue
        if w.startswith('Y20'): out.append(w); continue
        if len(w)>=5 and any(len(x)>=5 and fuzz.ratio(w,x)>=85 for x in bt): continue
        if len(w)==1 and w.isdigit(): w=SYN.get(w,w)
        out.append(SYN.get(w,w))
    return out
def tokmatch(L,I):
    """returns (missing_from_item, extra_in_item) with prefix + joined-word tolerance"""
    if not L and not I: return [],[]
    jl=''.join(L); ji=''.join(I)
    if jl==ji: return [],[]
    miss=[];used=set()
    for i,w in enumerate(L):
        ok=False
        for j,x in enumerate(I):
            if j in used: continue
            if w==x or (len(w)>=3 and (x.startswith(w) or w.startswith(x)) and min(len(w),len(x))>=3) or (len(w)>=5 and fuzz.ratio(w,x)>=85):
                used.add(j); ok=True; break
        if not ok and len(w)>=4 and w in ji: ok=True
        if not ok and len(w)==1 and len(L)>1: ok=True
        if not ok: miss.append(w)
    extra=[x for j,x in enumerate(I) if j not in used and x not in jl]
    return miss,extra
# item index
def iparse(x):
    nm=str(x['Item']); sg=nm.split(' · ')
    name=sg[1] if len(sg)>1 and nbrand(sg[0])==nbrand(x['Brand']) else sg[0]
    kind=' '.join(sg[2:]).upper(); pt=str(x['Product type'] or '')
    f=flags(nm); f['tester']=f['tester'] or 'TESTER' in kind or 'Tester' in pt
    f['set']=f['set'] or bool(re.search(r'\bSET\b',kind)) or 'Set' in pt
    f['mini']=f['mini'] or 'MINI' in kind or pt in('Mini','Sample / Vial')
    f['body']=f['body'] or pt in('Body care','Body Mist','Deodorant') or 'BODY' in kind or 'MIST' in kind
    sz=x['Size ml'] if isinstance(x['Size ml'],(int,float)) and x['Size ml'] else None
    c=str(x['EDT / EDP / Parfum'] or '') or None
    c={'EXTRAIT':'EXTRAIT','PARFUM':'PARFUM','EDP':'EDP','EDT':'EDT','EDC':'EDC','MIST':'MIST'}.get(c,c)
    nc=conc(name)
    if nc in ('LEPARFUM','ELIXIR','ABSOLU','INTENSE','PROFUMO'): c2=nc
    else: c2=None
    return dict(item=nm,brand=nbrand(x['Brand']),brandraw=x['Brand'],name=name,tk=toks(name,x['Brand']),size=sz,conc=c,flank=c2,gender=x['Gender'] if x['Gender'] in('M','W','U') else None,**f,upcs=x.get('_upcs',[]),car=car.get(nm,set()))
BP=pickle.load(open('brandpairs.pkl','rb'))
DENY={frozenset(x) for x in [('TOMMYBAHAMA','TOMMYHILFIGER'),('CLEAN','CAROLINAHERRERA'),('FRESH','MERCEDESBENZ'),('ELIZABETHTAYLOR','ELIZABETHARDEN'),('LEFALCONE','UNDEFINED')]}
BG=collections.defaultdict(set)
for (a,b),n in BP.items():
    if n>=5 and frozenset((a,b)) not in DENY and (a.startswith(b[:5]) or b.startswith(a[:5]) or a in b or b in a or fuzz.ratio(a,b)>=80): BG[a].add(b); BG[b].add(a)
for a,b in [('ARMAF','STERLING'),('CURVE','LIZCLAIBORNE'),('VICTORINOX','SWISSARMY'),('NRODR','NARCISORODRIGUEZ'),('CHERRERA','CAROLINAHERRERA'),('SFERRAGAMO','SALVATOREFERRAGAMO'),('JESUSDELPOZO','HALLOWEENPERFUMES'),('JDELPOZO','JESUSDELPOZO'),('HALLOWEEN','JESUSDELPOZO'),('MAISONALHAMBRA','ALHAMBRA'),('MAISONALHAMBRAPERFUMES','MAISONALHAMBRA'),('BAHARARA','BHARARA'),('BULGARI','BVLGARI')]:
    BG[a].add(b); BG[b].add(a)
def brands_for(b):
    out={b}|BG.get(b,set())
    for x in list(out): out|=BG.get(x,set())
    return out
IDX=collections.defaultdict(list)
P=[]
for x in items:
    p=iparse(x); P.append(p); IDX[p['brand']].append(p)
RELIABLE={'PCA','MTZ'}
def rel(p,brand):
    s=p['car']; r=len(s&RELIABLE)+(1 if brand=='ARMAF' and 'PPW' in s else 0)
    return (r,len(s-{'HAZ'}))
def resolve(desc,brand_read,vendor,_relax=False):
    b=nbrand(brand_read)
    desc=clean(desc)
    if not b: return dict(state='NO BRAND',cands=[])
    L=toks(desc,brand_read); f=flags(desc); sz=size(desc); c=conc(desc); g=gender(desc)
    flank=c if c in('LEPARFUM','ELIXIR','ABSOLU','INTENSE','PROFUMO') else None
    basec='PARFUM' if c=='LEPARFUM' else (c if c in ('EDP','EDT','EDC','PARFUM','EXTRAIT','MIST') else None)
    if flank and flank in L: L=[w for w in L if w!=flank]
    if flank=='LEPARFUM': L=[w for w in L if w not in('LE',)]
    cands=[];why=[]
    pool=[p for bb in brands_for(b) for p in IDX.get(bb,[])]
    for p in pool:
        if p['tester']!=f['tester'] or p['set']!=f['set'] or p['refill']!=f['refill']: continue
        if f['mini']!=p['mini'] and not f['set']: continue
        if sz and p['size'] and not same_size(sz,p['size']): continue
        if g and p['gender'] in('M','W') and g!=p['gender']: continue
        if not _relax and basec and p['conc'] and basec!=p['conc'] and not (basec=='PARFUM' and p['conc']=='EXTRAIT'): continue
        ptk=[w for w in p['tk'] if w not in('LEPARFUM',)]
        if (p['flank'] or conc(p['name']))=='LEPARFUM': ptk=[w for w in ptk if w!='LE']
        pfl=p['flank'] or (conc(p['name']) if conc(p['name']) in('ELIXIR','ABSOLU','INTENSE','PROFUMO','LEPARFUM') else None)
        if flank=='LEPARFUM' and not pfl and p['conc'] in ('PARFUM','EXTRAIT'): pfl='LEPARFUM'
        if (flank or None)!=(pfl or None):
            # flanker word (Le Parfum / Elixir / Intense / Absolu) must match exactly
            if not (flank=='INTENSE' and 'INTENSE' in ptk) and not (pfl=='INTENSE' and 'INTENSE' in L): continue
        miss,extra=tokmatch(L,[w for w in ptk if w not in('ELIXIR','ABSOLU','INTENSE','PROFUMO')])
        if miss: continue
        cands.append((len(extra),p,extra))
    if not cands:
        if not _relax and basec and not flank:
            r2=resolve(desc,brand_read,vendor,_relax=True)
            if r2.get('best'): r2['state']='RESOLVED — line type ('+basec+') differs from item ('+str(r2['best']['conc'])+')'; r2['assum']=(r2.get('assum') or [])+['vendor wrote '+basec]; return r2
        return dict(state='NO CANDIDATE',cands=[],L=L,sz=sz,c=c,g=g,f=f)
    best=min(e for e,_,_ in cands); top=[(p,ex) for e,p,ex in cands if e==best]
    if not L and best>0 and len(top)>1: return dict(state='AMBIGUOUS (line names only the brand)',cands=[t[0] for t in top],L=L)
    assum=[]
    if len(top)>1 and not sz:
        full=[t for t in top if t[0]['size'] and 75<=t[0]['size']<=125]
        if full: top=full; assum.append('no size on line → regular full size (75–125 ml)')
    if len(top)>1 and not basec:
        cc=collections.Counter(t[0]['conc'] for t in top)
        if len(cc)>1:
            topc=max(cc,key=lambda k:sum(rel(t[0],b)[1] for t in top if t[0]['conc']==k))
            n2=sorted((sum(rel(t[0],b)[1] for t in top if t[0]['conc']==k) for k in cc),reverse=True)
            if n2[0]>=2*max(1,n2[1]): top=[t for t in top if t[0]['conc']==topc]; assum.append(f'no type on line → {topc} (most carried)')
    if len(top)>1 and not g:
        gg=collections.Counter(t[0]['gender'] for t in top)
        if len(gg)>1: return dict(state='AMBIGUOUS (gender not on line)',cands=[t[0] for t in top],L=L)
    if len(top)>1:
        # same product, twin items? prefer reliable-source carried
        top.sort(key=lambda t:rel(t[0],b),reverse=True)
        r0,r1=rel(top[0][0],b),rel(top[1][0],b)
        same=all(t[0]['size']==top[0][0]['size'] and (t[0]['conc'] or top[0][0]['conc'])==(top[0][0]['conc'] or t[0]['conc']) and (t[0]['gender'] in(None,top[0][0]['gender']) or top[0][0]['gender'] is None) and t[0]['tk']==top[0][0]['tk'] for t in top)
        if same: return dict(state='RESOLVED — TWIN ITEMS (merge)',best=top[0][0],cands=[t[0] for t in top],assum=assum+['twin items: same name/size/type'],extra=top[0][1])
        return dict(state='AMBIGUOUS',cands=[t[0] for t in top],L=L)
    p,ex=top[0]
    if ex: return dict(state='PARTIAL — item name has extra words: '+' '.join(ex),cands=[p],L=L)
    st='EXACT' if not assum else 'RESOLVED (with assumption)'
    return dict(state=st,best=p,cands=[p],assum=assum,extra=ex)
