import pickle, openpyxl, re, collections
from openpyxl.styles import PatternFill, Font, Alignment
from rapidfuzz import fuzz
exec(open('tmatch.py').read())
exec(open('tmatch2.py').read())
exec(open('fallback.py').read())
D=pickle.load(open('data.pkl','rb')); oh=D['oh']; bc=D['bc']
u2it=collections.defaultdict(set)
for it,o in oh.items():
    if o['barcode']: u2it[o['barcode']].add(it)
for it,us in bc.items():
    for u in us: u2it[u].add(it)
nontest=collections.defaultdict(list)
for i,o in oh.items():
    if 'TESTER' not in o['cat'] and o['main']=='FRAGRANCE & BEAUTY': nontest[o['brand'][:4]].append((i,o,norm(o['name']),ml(o['name'])))
def find(brand,upc,desc,size,section):
    u=''.join(ch for ch in str(upc or '') if ch.isdigit()).lstrip('0')
    its=[i for i in u2it.get(u,[]) if i in oh] if u else []
    if its:
        i=sorted(its,key=lambda i:(-oh[i]['qty008'],-oh[i]['qty']))[0]; return i,'UPC'
    tester='TESTER' in section.upper()
    if tester:
        it2,how2=tmatch(dict(upc='',desc=str(desc),sec=section,brand=brand))
        return (it2,how2) if it2 else fallback(desc,section)
    else:
        cands=nontest.get(str(brand or '').upper().replace(' ','')[:4],[])
        s=size if isinstance(size,(int,float)) else ml(desc)
        cands=[c for c in cands if c[3] is None or s is None or abs(c[3]-s)<=5]
        m=None
        if cands:
            b=max(cands,key=lambda c:(fuzz.token_sort_ratio(norm(desc),c[2]),c[1]['qty008']))
            sc=fuzz.token_sort_ratio(norm(desc),b[2]); m=(b,sc) if sc>=90 else None
    if m: return m[0][0],'NAME %d'%m[1]
    return fallback(desc,section)
YL=PatternFill('solid',fgColor='FFF2CC'); RD=PatternFill('solid',fgColor='F8CBAD'); GR=PatternFill('solid',fgColor='E2EFDA')
src='/mnt/user-data/uploads/Desktop/12-03-2026-LISTA DE PRECIOS - FINAL.xlsx'
wb=openpyxl.load_workbook(src)
BL=PatternFill('solid',fgColor='DDEBF7')
def fillupc(r,d):
    if d.get('hkbc') and not str(r[1].value or '').strip():
        r[1].value=d['hkbc']; r[1].number_format='@'; r[1].fill=BL
def qtyfmt(q): return '500+' if q>500 else int(q)
info={}   # key (desc) -> data
# pass on cash sheets (Spanish + English share rows in same order)
for sh in ['Oferta - Español','Offer']:
    ws=wb[sh]; sec=''
    for r in ws.iter_rows(min_row=5):
        if r[0].value and r[1].value is None and r[7].value is None: sec=str(r[0].value); continue
        if not isinstance(r[7].value,(int,float)): continue
        key=(r[2].row,)
        if sh=='Oferta - Español':
            it,how=find(r[0].value,r[1].value,r[2].value,r[3].value,sec)
            o=oh.get(it); p10=o['p10'] if o and isinstance(o['p10'],(int,float)) and o['p10'] else None
            old=r[7].value; new=old; ch=''
            if p10 is not None and p10<old-0.004: new=p10; ch='LOWERED TO P10'
            q008=o['qty008'] if o else None
            info[r[2].row]=dict(sec=sec,brand=r[0].value,upc=r[1].value,desc=r[2].value,oldqty=r[6].value,q008=q008,old=old,new=new,ch=ch,it=it,how=how,p10=p10,cost=(o['cost'] if o and isinstance(o['cost'],(int,float)) else None),name=(o['name'] if o else None),hkbc=(sorted(set(b.strip() for b in [o['barcode']]+bc.get(it,[]) if b and b.strip()),key=lambda b:(-len(b),b))[0] if o and any(b and b.strip() for b in [o['barcode']]+bc.get(it,[])) else None))
        d=info.get(r[2].row)
        if d is None: continue
        if sh=='Offer': d['desc_en']=r[2].value; d['sec_en']=sec
        if d['new']!=d['old']: r[7].value=d['new']; r[7].fill=YL
        fillupc(r,d)
        if d['q008'] is not None:
            r[6].value=qtyfmt(d['q008']); 
            if d['q008']<=0: r[6].fill=RD
        else: r[6].fill=RD
# credit sheet: same row order
ws=wb['Lista Crédito - Español']
for r in ws.iter_rows(min_row=5):
    d=info.get(r[2].row)
    if not d or not isinstance(r[7].value,(int,float)): continue
    d['oldcred']=r[7].value
    if d['new']!=d['old']: r[7].value=round(d['new']+(r[7].value-d['old']),2); r[7].fill=YL
    d['newcred']=r[7].value
    fillupc(r,d)
    if d['q008'] is not None:
        r[6].value=qtyfmt(d['q008']); 
        if d['q008']<=0: r[6].fill=RD
    else: r[6].fill=RD
# sanity: rows align
bad=sum(1 for r in wb['Lista Crédito - Español'].iter_rows(min_row=5) if r[2].row in info and r[2].value!=info[r[2].row]['desc'])
print('row misalign',bad)
# Laredo competitor tab
lar={}
for r in wb['Más barato que Laredo'].iter_rows(min_row=5,values_only=True):
    if r[3]: lar[str(r[3]).strip()]=(r[9],r[10],r[11],r[12])
# Comparison tab (English)
from openpyxl.utils import get_column_letter as CL
cp=wb.create_sheet('Comparison 12-07-2026',0)
cols=['Section','Brand','UPC','Description','Qty 008 (12-07)','Qty all warehouses','On order','Last received (any warehouse)','Last received 008','Qty last received 008','Last supplier','Qty before (12-03)','Cash before','NEW CASH','NEW CREDIT','HK Price 10','Cash − P10','HK cost 12-07','Cash margin','Credit margin','La Esperanza','Broadway','Omni (Sonia)','Lowest in Laredo','Change','HK item #','HK name','How matched','HK barcode']
C={n:CL(i+1) for i,n in enumerate(cols)}
cp.append(cols)
for c in cp[1]: c.font=Font(name='Arial',bold=True); c.fill=PatternFill('solid',fgColor='D9E1F2'); c.alignment=Alignment(wrap_text=True,vertical='top')
for d in info.values():
    l=lar.get(str(d['desc']).strip(),(None,)*4); o=oh.get(d['it']) if d['it'] else None
    v={'Section':(d.get('sec_en') or d['sec']).split('—')[0].strip(),'Brand':d['brand'],'UPC':d.get('hkbc') if not str(d['upc'] or '').strip() else d['upc'],'Description':d.get('desc_en') or d['desc'],
       'Qty 008 (12-07)':d['q008'],'Qty all warehouses':o['qty'] if o else None,'On order':(o['onorder'] or None) if o else None,
       'Last received (any warehouse)':o['lastrec'] if o else None,'Last received 008':o.get('lastrec008') if o else None,'Qty last received 008':o.get('lastq008') if o else None,'Last supplier':o.get('lastvendor') if o else None,
       'Qty before (12-03)':d['oldqty'],'Cash before':d['old'],'NEW CASH':d['new'],'NEW CREDIT':d.get('newcred'),'HK Price 10':d['p10'],'HK cost 12-07':d['cost'],
       'La Esperanza':l[0],'Broadway':l[1],'Omni (Sonia)':l[2],'Lowest in Laredo':l[3],'Change':'LOWERED TO P10' if d['ch'] else '','HK item #':d['it'],'HK name':d['name'],'How matched':d['how'],'HK barcode':d.get('hkbc')}
    cp.append([v.get(c) for c in cols]); n=cp.max_row
    cp[f"{C['Cash − P10']}{n}"]=f'=IF({C["HK Price 10"]}{n}="","",{C["NEW CASH"]}{n}-{C["HK Price 10"]}{n})'
    cp[f"{C['Cash margin']}{n}"]=f'=IF(OR({C["HK cost 12-07"]}{n}="",{C["HK cost 12-07"]}{n}=0),"",({C["NEW CASH"]}{n}-{C["HK cost 12-07"]}{n})/{C["NEW CASH"]}{n})'
    cp[f"{C['Credit margin']}{n}"]=f'=IF(OR({C["HK cost 12-07"]}{n}="",{C["HK cost 12-07"]}{n}=0,{C["NEW CREDIT"]}{n}=""),"",({C["NEW CREDIT"]}{n}-{C["HK cost 12-07"]}{n})/{C["NEW CREDIT"]}{n})'
    if d['ch']: [setattr(c,'fill',YL) for c in cp[n]]
    if d['q008'] is None or d['q008']<=0: cp[f"{C['Qty 008 (12-07)']}{n}"].fill=RD
    if d.get('hkbc') and not str(d['upc'] or '').strip(): cp[f"{C['UPC']}{n}"].fill=PatternFill('solid',fgColor='DDEBF7')
W={'Section':14,'Brand':12,'UPC':15,'Description':44,'HK name':36,'Last supplier':22,'Change':15,'HK barcode':16,'How matched':11}
for i,cn in enumerate(cols,1): cp.column_dimensions[CL(i)].width=W.get(cn,10)
for cn in ['Cash before','NEW CASH','NEW CREDIT','HK Price 10','Cash − P10','HK cost 12-07','La Esperanza','Broadway','Omni (Sonia)','Lowest in Laredo']:
    for c in cp[C[cn]][1:]: c.number_format='$#,##0.00;[Red]-$#,##0.00'
for cn in ['Cash margin','Credit margin']:
    for c in cp[C[cn]][1:]: c.number_format='0.0%;[Red]-0.0%'
for cn in ['Last received (any warehouse)','Last received 008']:
    for c in cp[C[cn]][1:]: c.number_format='mm/dd/yyyy'
for c in cp[C['UPC']][1:]+cp[C['HK barcode']][1:]: c.number_format='@'
cp.freeze_panes='E2'; cp.auto_filter.ref=cp.dimensions; cp.row_dimensions[1].height=42
for row in cp.iter_rows(min_row=2):
    for c in row: c.font=Font(name='Arial',size=10)
# summary
st=collections.Counter()
for d in info.values():
    st['items']+=1; st['found' if d['it'] else 'not found']+=1; st['lowered']+= bool(d['ch'])
    st['qty008=0']+= (d['q008'] is not None and d['q008']<=0)
    if d['p10'] is not None and 'TESTER' in d['sec'].upper():
        st['tester ours lower' if d['old']<d['p10']-0.004 else ('tester ours higher' if d['old']>d['p10']+0.004 else 'tester same')]+=1
sm=wb.create_sheet('Summary 12-07-2026',0)
nd=sum(1 for d in info.values() if d['it'] and oh[d['it']]['lastrec'])
for k,v in [('Price list updated with HK On Hand report 12-07-2026 — quantities from Laredo warehouse 008',None),('Items on the list',st['items']),('Linked to HK (UPC or name)',st['found']),('Not found in HK',st['not found']),('Cash prices lowered to HK Price 10 (credit = new cash + same spread)',st['lowered']),('Items with 0 in warehouse 008 (red)',st['qty008=0']),('Items with a last-received date',nd),('Testers: our 12-03 price LOWER than HK P10',st['tester ours lower']),('Testers: our 12-03 price HIGHER than HK P10 (lowered to P10)',st['tester ours higher']),('Testers: same',st['tester same']),('HK barcode added where the list had no UPC (blue)',sum(1 for d in info.values() if d.get('hkbc') and not str(d['upc'] or '').strip())),('Yellow = price changed; red = no stock in 008 or not found; blue = HK barcode added',None),('Last received dates come from the HK On Hand list and the Purch Rec Log (latest receipt per item)',None)]:
    sm.append([k,v])
sm.column_dimensions['A'].width=80
for row in sm.iter_rows():
    for c in row: c.font=Font(name='Arial',size=10)
sm['A1'].font=Font(name='Arial',size=12,bold=True)
out='/mnt/user-data/outputs/12-07-2026-LISTA DE PRECIOS - ACTUALIZADA.xlsx'; wb.save(out)
print(dict(st))
pickle.dump(info,open('info.pkl','wb'))
