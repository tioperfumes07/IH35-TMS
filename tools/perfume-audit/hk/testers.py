import pickle,collections,datetime,math,re
from openpyxl import Workbook
from openpyxl.styles import Font,PatternFill,Alignment
from openpyxl.utils import get_column_letter as CL
exec(open('build.py').read().split('# ---------- consolidated')[0])
SA=pickle.load(open('sales.pkl','rb'))
sales=collections.defaultdict(list)
for r in SA[1:]:
    if not r or r[3]!='008' or not r[9] or (r[10] or 0)/r[9]<1: continue
    sales[str(r[4])].append((r[1].date() if hasattr(r[1],'date') else r[1],r[9],r[10],r[11] or 0))
def r25(x): return math.floor(x*4+1e-9)/4 if x else x
TP=0.70; ONYX={'106527':0.75}
rows=[]; why=collections.Counter()
T=[d for d in I8 if d['kind']=='Tester']
for d in T:
    it=d['item']; how,vu,(lbp,lbv),comp,nv=vinfo(it)
    rg=items.get(d.get('regular') or '')
    rprice=None; rsrc=''
    if rg:
        if rg['ourcash']: rprice,rsrc=rg['ourcash'],'our list'
        elif rg['p10']: rprice,rsrc=rg['p10'],'HK Price 10'
    s=sales.get(it,[])
    last=max(s) if s else None
    sq=sum(x[1] for x in s); snet=sum(x[2] for x in s); scost=sum(x[3] for x in s)
    lastp=round(last[2]/last[1],2) if last else None
    lar={k:comp[k] for k in ('ESPERANZA','SONIA','BROADWAY') if k in comp}
    lowlar=min(lar.items(),key=lambda x:x[1]) if lar else None
    if it in ONYX and rprice: cand,rule=rprice*ONYX[it],'Owner override: 75% of regular'
    elif lastp: cand,rule=lastp,'1 · Last sold price 008'
    elif lbp: cand,rule=lbp,'2 · Lowest vendor tester price ('+lbv+')'
    elif rprice: cand,rule=rprice*TP,'3 · Regular × 70%'
    elif d['ourcash']: cand,rule=d['ourcash'],'4 · Our current list price'
    elif d['p10']: cand,rule=d['p10'],'5 · HK Price 10 (no sale, vendor or regular)'
    else: cand,rule=None,'No price source — set manually'
    if cand and lowlar and lowlar[1]<=cand and it not in ONYX:
        cand=lowlar[1]*0.90; rule+=' → 10% under '+lowlar[0]
    rec=r25(cand) if cand else None
    why[rule.split(' (')[0].split(' →')[0]]+=1
    cost=d['cost'] or (round(scost/sq,2) if sq and scost else None)
    lr=d['lr008'] or d['lrany']
    flags=[]
    if rec and cost and rec<cost: flags.append('below cost')
    if lastp and rprice and lastp>rprice*0.75: flags.append('sold above 75% of regular')
    if rec and rprice and rec>rprice*0.75: flags.append('recommended above 75% of regular')
    if not d['cost']: flags.append('HK cost $0')
    rows.append([d['section'],d['fbrand'],d['our_desc'],d['size'],d['type'],{'W':'Women','M':'Men','U':'Unisex'}.get(d['gender'],''),it,d['upc'] or (', '.join(vu)),
        (rg or {}).get('upc',''),d['q008'],lr,d['aging'],d['cost'] or None,d['pp'] or None,d['p10'],d['ourcash'],
        (rg or {}).get('item',''),(rg or {}).get('our_desc',''),(rg or {}).get('q008'),(rg or {}).get('cost'),rprice,rsrc,None,None,
        lastp,(last[0] if last else None),sq or None,(round(snet/sq,2) if sq else None),
        lbp,lbv,nv or None,comp.get('ESPERANZA'),comp.get('SONIA'),comp.get('BROADWAY'),comp.get('OMNI'),
        rule,rec,None,'; '.join(flags)])
hdr=['Section','Brand','Description','Size ml','Type','Gender','Item #','UPC','Regular UPC','Qty 008','Last received','Aging days','HK avg cost','HK last cost','HK Price 10','Our list price now',
 'Regular item #','Regular description','Regular qty 008','Regular avg cost','Regular price','Regular price from','Regular × 70%','Regular × 75%',
 'Last sold price 008','Last sold date','Sold qty 10/01–11/22','Avg sold price','Lowest vendor tester price','Lowest vendor','# vendors','Esperanza','Sonia','Broadway','Omni',
 'Rule applied','Recommended price','Recommended ÷ regular','Flags']
rows.sort(key=lambda r:(ORDER.index(r[0]),r[1],r[2]))
wb=Workbook(); ws=wb.active; ws.title='Testers 008'
ws.append(hdr)
for c in range(1,len(hdr)+1):
    x=ws.cell(1,c); x.font=H; x.fill=HF; x.alignment=Alignment(wrap_text=True,vertical='center')
ws.row_dimensions[1].height=42
cur=None
for r in rows:
    if r[0]!=cur:
        cur=r[0]; ws.append([cur]); ws.cell(ws.max_row,1).font=BF; ws.cell(ws.max_row,1).fill=SF
    ws.append(r); n=ws.max_row
    ws.cell(n,23).value=f'=IF(U{n}="","",ROUND(U{n}*0.7,2))'; ws.cell(n,24).value=f'=IF(U{n}="","",ROUND(U{n}*0.75,2))'
    ws.cell(n,38).value=f'=IF(OR(U{n}="",AK{n}=""),"",AK{n}/U{n})'
for col in range(1,len(hdr)+1):
    h=hdr[col-1]; f=None
    if 'date' in h.lower() or h=='Last received': f='mm/dd/yyyy'
    elif '÷' in h: f='0%'
    elif any(k in h.lower() for k in ('price','cost','×','esperanza','sonia','broadway','omni')): f='$#,##0.00'
    if f:
        for rr in ws.iter_rows(min_row=2,min_col=col,max_col=col):
            for c in rr: c.number_format=f
    ws.column_dimensions[CL(col)].width=40 if h in('Description','Regular description','Rule applied') else 26 if h in ('Flags','Lowest vendor') else 12
ws.freeze_panes='D2'; ws.auto_filter.ref=f'A1:{CL(len(hdr))}{ws.max_row}'
s2=wb.create_sheet('Rules & counts')
L=[['TESTER PRICING — WAREHOUSE 008 LAREDO (HK on-hand 12-07-2026)'],[],
['Rule (existing, unchanged — 11-25 rule, app tester_pct 70):'],['1. Last price this tester sold for out of 008 (HK invoiced sales 10/01–11/22).'],['2. If never sold: lowest vendor tester price in the app (buy vendors).'],['3. If no vendor carries it: regular item price × 70% (regular price = our list price, else HK Price 10).'],
['4. Else our current list price for the tester; 5. else HK Price 10 for the tester (no sale, no vendor, no linked regular).'],['Then: if Esperanza, Sonia or Broadway sells it the same or lower, price 10% under the lowest of them.'],['Owner override: Tous Onyx tester (106527) = 75% of the regular price.'],['Prices rounded down to the nearest $0.25. Regular × 70% and × 75% shown on every row for comparison; flag "sold above 75% of regular" marks last sold prices above 75%.'],
['Sales lines under $1 a piece (no-charge lines) are ignored.'],['Testers in HK have $0 cost on 97 of 108 sold items; where HK cost is $0 the flag "HK cost $0" is set.'],[],['Rule used','Testers']]+[[k,v] for k,v in why.most_common()]+[['Total testers in 008',len(rows)],['Pieces',sum(r[9] for r in rows)]]
for r in L: s2.append(r)
s2['A1'].font=Font(name='Arial',bold=True,size=14); s2.column_dimensions['A'].width=110
wb.save('/mnt/user-data/outputs/12-09-2026-TESTERS-PRICING-LAREDO-008.xlsx'); print(why, len(rows))
fl=collections.Counter(f for r in rows for f in r[-1].split('; ') if f); print(fl)
on=[r for r in rows if r[6]=='106527']; print(on)
