import re
from rapidfuzz import fuzz as _fz
_F={i:o for i,o in oh.items() if o['main']=='FRAGRANCE & BEAUTY'}
_STOP=set('HOMBRE DAMA MAN WOMAN MEN WOMEN TESTER T W M WT MT U UT S WS MS SP SPRAY EDT EDP PARFUM EAU DE TOILETTE ML NEW THE FOR POUR'.split())
_DIST={'ULTRA','INTENSE','ELIXIR','ABSOLUTE','NOIR','GOLD','PRIVE','EXTREME','BLUE','SPORT','NIGHT','RED','BLACK','PLATINUM','ROSE','LEGEND','REFILL'}
def _toks(s):
    s=s.upper().replace('D&G','DG').replace('&',' ')
    s=re.sub(r'\d+(\.\d+)?\s*ML','',s); s=re.sub(r'[^A-Z0-9 ]',' ',s)
    return ' '.join(w for w in s.split() if w not in _STOP)
def _ml(s):
    m=re.search(r'(\d+(?:\.\d+)?)\s*ML',s.upper()); return float(m.group(1)) if m else None
def _conc(s):
    s=s.upper()
    for c in ['EDP','EDT','PARFUM','EDC','ELIXIR']:
        if c in s: return c
def _isT(s): return bool(re.search(r'TESTER|\((W|M|U)?T\)',s.upper()))
def _isSet(s): return 'SET' in s.upper()
def _g(s):
    s=s.upper()
    if re.search(r'\bDAMA\b|\bWOMAN\b|\(W',s): return 'W'
    if re.search(r'\bHOMBRE\b|\bMAN\b|\(M',s): return 'M'
_PN=D['pname']; _PV=D['prev']
_O17={i:n for i,n in _PN.items() if i not in oh and _PV.get(i) and _PV[i][0]>0}
def fallback17(desc,section):
    s=str(desc); t=_toks(s); best=None
    tester='TESTER' in section.upper() or _isT(s)
    for i,n in _O17.items():
        if _isT(n)!=tester: continue
        a,b=_ml(s),_ml(n)
        if a and b and abs(a-b)>5: continue
        sc=_fz.token_sort_ratio(t,_toks(n))
        if not best or sc>best[0]: best=(sc,i)
    if best and best[0]>=90:
        i=best[1]; q,v=_PV[i]
        oh[i]=dict(brand='',model='',name=_PN[i],group='',cat='11-17 ONLY (sold out by 12-07)',main='FRAGRANCE & BEAUTY',barcode='',p10=None,p20=None,p30=None,p40=None,pp=round(v/q,2),cost=round(v/q,2),sp=None,qty=0,qty008=0,onorder=0,lastrec=None,lastrec008=None,lastq008=None,lastvendor=None)
        return i,'11-17 NAME %d'%best[0]
    return None,'NOT FOUND'
def fallback(desc,section):
    s=str(desc); t=_toks(s); ts=set(t.split()); best=None
    tester='TESTER' in section.upper() or _isT(s)
    for i,o in _F.items():
        n=o['name']
        if _isT(n)!=tester or _isSet(n)!=_isSet(s): continue
        a,b=_ml(s),_ml(n)
        if a and b and not (abs(a-b)<=5 or (a==100 and b in (105,120,125)) or (b==100 and a in (105,120,125))): continue
        ga,gb=_g(s),_g(n)
        if ga and gb and ga!=gb: continue
        ca,cb=_conc(s),_conc(n)
        if ca and cb and ca!=cb and not _isSet(s): continue
        tn=_toks(n)
        if (set(tn.split())-ts)&_DIST: continue
        sc=_fz.token_set_ratio(t,tn)*0.5+_fz.token_sort_ratio(t,tn)*0.5
        key=(round(sc,3),o['qty008'],o['qty'])
        if not best or key>best[0]: best=(key,i)
    if best and best[0][0]>=76: return best[1],'NAME2 %d'%best[0][0]
    return fallback17(desc,section)
