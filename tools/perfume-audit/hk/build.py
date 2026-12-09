import pickle,re,collections,datetime
from openpyxl import Workbook
from openpyxl.styles import Font,PatternFill,Alignment
from openpyxl.utils import get_column_letter as CL
S=pickle.load(open('S.pkl','rb')); items=pickle.load(open('items.pkl','rb'))
res,vrows=pickle.load(open('vmatch.pkl','rb')); BR=pickle.load(open('brandmap.pkl','rb'))
nov=pickle.load(open('nov.pkl','rb')); INFO=pickle.load(open('../oh/info.pkl','rb'))
RD=datetime.date(2026,12,7); BEAUTY='FRAGRANCE & BEAUTY'
def nb(s): return re.sub(r'\s+',' ',re.sub(r'^[-\s]+','',str(s or '').upper()).replace('&',' AND ').replace('.',' ')).strip()
IC={str(r[0]):(r[1],r[2]) for r in S['Items by Category'][1:] if r and r[0]}
def isb(it): return IC.get(str(it),(0,0))[1]==BEAUTY
OL={}
for v in INFO.values():
    if v.get('it'): OL.setdefault(str(v['it']),v)
for it,d in items.items():
    d['fbrand']=BR.get(nb(d['brand']),nb(d['brand']))
    o=OL.get(it)
    d['our_desc']=o['desc_en'] if o else d['desc']
    d['ourcash']=o['new'] if o else None; d['ourcred']=o.get('newcred') if o else None
    d['upc']=d['barcodes'][0] if d['barcodes'] else ''
# Nov 008
NOV={}
for r in nov[8:]:
    if not r or not r[1] or r[5]!='008' or not isb(r[1]): continue
    it=str(r[1]); n=NOV.setdefault(it,dict(name=r[2],q=0,v=0,b=[0]*5))
    n['q']+=r[6] or 0; n['v']+=r[8] or 0
    for k,c in enumerate((12,14,16,18,21)): n['b'][k]+=r[c] or 0
ORDER=['Men','Women','Unisex','Tester Men','Tester Women','Tester Unisex','Set Men','Set Women','Set Unisex','Blotters & other','Minis & samples','Gift with purchase','Body products','Cosmetics & skin care']
def sk(d): return (ORDER.index(d['section']),d['fbrand'],d['our_desc'])
def bucket(a):
    if a is None: return 'No receipt date'
    return '0-30' if a<=30 else '31-60' if a<=60 else '61-90' if a<=90 else '91-120' if a<=120 else '121-180' if a<=180 else '181-365' if a<=365 else '365+'
def vinfo(it):
    how,hit=res.get(it,('',[]))
    vu=sorted({u for x in hit for u in x['upcs']})
    buy=[(p,v) for x in hit for v,k,p in [(a,b,c) for a,b,c in x['prices']] if k=='buy']
    comp=collections.defaultdict(list)
    for x in hit:
        for v,k,p in x['prices']:
            if k=='sell': comp[v].append(p)
    lb=min(buy) if buy else (None,'')
    return how,vu,lb,{k:min(v) for k,v in comp.items()},len({v for _,v in buy})
OUR=['Section','Brand','Description','Size ml','Type','Gender','Kind']
def our(d): return [d['section'],d['fbrand'],d['our_desc'],d['size'],d['type'],{'W':'Women','M':'Men','U':'Unisex'}.get(d['gender'],''),d['kind']]
EXTRA=['UPC (HK barcode)','Qty 008','Avg cost','Last cost','Last received 008','Aging days']
def extra(d):
    lr=d['lr008'] or d['lrany']
    return [d['upc'],d['q008'],d['cost'],d['pp'],lr,d['aging']]
H=Font(name='Arial',bold=True,color='FFFFFF'); HF=PatternFill('solid',fgColor='1F3A5F'); OF=PatternFill('solid',fgColor='DCE6F1')
SF=PatternFill('solid',fgColor='FCE4D6'); BF=Font(name='Arial',bold=True); NF=Font(name='Arial',size=10)
def sheet(wb,title,hdr,rows,ourn=0,fmt=None,widths=None,secrow=None):
    ws=wb.create_sheet(title); ws.append(hdr)
    for c in range(1,len(hdr)+1):
        x=ws.cell(1,c); x.font=H; x.fill=HF if c>ourn else PatternFill('solid',fgColor='2E7D32'); x.alignment=Alignment(wrap_text=True,vertical='center')
    ws.row_dimensions[1].height=32
    cur=None
    for r in rows:
        if secrow is not None and r[secrow]!=cur:
            cur=r[secrow]; ws.append([cur]); ws.cell(ws.max_row,1).font=BF; ws.cell(ws.max_row,1).fill=SF
        ws.append(r)
    ws.freeze_panes='B2' if not ourn else CL(min(ourn,3)+1)+'2'
    ws.auto_filter.ref=f"A1:{CL(len(hdr))}{ws.max_row}"
    for i,h in enumerate(hdr,1):
        ws.column_dimensions[CL(i)].width=(widths or {}).get(h, 40 if 'escription' in h or 'name' in h.lower() else 12)
        if fmt:
            f=fmt(h)
            if f:
                for row in ws.iter_rows(min_row=2,min_col=i,max_col=i):
                    for c in row:
                        if not isinstance(c.value,str): c.number_format=f
    return ws
def FMT(h):
    hl=h.lower()
    if 'date' in hl or 'received' in hl and 'qty' not in hl: return 'mm/dd/yyyy'
    if any(k in hl for k in ('cost','price','value','cash','credit','$','p10','p20','p30','p40','list')): return '$#,##0.00'
    if 'qty' in hl or 'days' in hl or 'pcs' in hl: return '#,##0'
    return None
def xd(v):
    if isinstance(v,(int,float)) and 20000<v<80000: return datetime.date(1899,12,30)+datetime.timedelta(days=int(v))
    return v
def xrow(r,hdr): return [xd(x) if h and 'date' in str(h).lower() else x for x,h in zip(r,hdr)]
I8=sorted([d for d in items.values() if d['q008'] or d['lines008']],key=sk)
wb=Workbook(); wb.remove(wb.active)
# ---------- consolidated
hdr=OUR+['Item #','UPC (HK barcode)','Other HK barcodes','Vendor UPC(s) found','UPC status','Qty 008','Available 008','On order 008','Locations 008','Qty all HK warehouses','Avg cost','Last cost','Value 008 (avg)','Price 10','Price 20','Price 30','Price 40','Our list cash','Our list credit','Last received 008','Last received (any whs)','Aging days','Aging bucket','Qty 008 on 11-17','Avg cost 11-17','Qty change vs 11-17','Status vs 11-17','Last receipt vendor','Last receipt PO','Last receipt qty','HK category','HK product name']
rows=[]; upcrows=[]
for d in I8:
    how,vu,lb,comp,nv=vinfo(d['item'])
    hb=set(b.lstrip('0') for b in d['barcodes'])
    if d['barcodes'] and how=='UPC': st='HK barcode confirmed by vendor lists'
    elif d['barcodes'] and vu: st='CONFLICT: HK barcode differs from vendor UPC (name match)'
    elif d['barcodes']: st='HK barcode only (no vendor carries it)'
    elif vu: st='No HK barcode — vendor UPC found by name'
    else: st='No UPC anywhere — needs manual lookup'
    if how=='UPC' and d['barcodes'] and not hb & {u.lstrip('0') for u in vu}: st='CHECK'
    n=NOV.get(d['item'])
    qn=n['q'] if n else None
    stat='Same item' if n else 'New since 11-17'
    lr8=d['lr008']; lra=d['lrany']
    rows.append(our(d)+[d['item'],d['upc'],', '.join(d['barcodes'][1:]),', '.join(vu),st,d['q008'],d['avail008'],d['onorder008'],len(set(d['locs008'])),d['qall'],d['cost'],d['pp'],None,d['p10'],d['p20'],d['p30'],d['p40'],d['ourcash'],d['ourcred'],lr8,lra,d['aging'],bucket(d['aging']),qn,(round(n['v']/n['q'],2) if n and n['q'] else None),(d['q008']-qn if n else None),stat,d.get('lastrec_vendor'),d.get('lastrec_po'),d.get('lastrec_q008'),d['category'],d['name'].replace('\n',' ')])
    rg=items.get(d.get('regular') or '',{})
    if st.startswith('No UPC') and d['kind']=='Tester' and rg.get('barcodes'): st='Tester: no own UPC — regular item UPC shown'
    upcrows.append(our(d)+[d['item'],d['upc'],', '.join(d['barcodes'][1:]),', '.join(vu),how or 'none',st,d['q008'],rg.get('item',''),', '.join(rg.get('barcodes',[]))])
ws=sheet(wb,'On hand 008 consolidated',hdr,rows,ourn=7,fmt=FMT,secrow=0,widths={'Brand':20,'Description':44,'HK product name':44,'UPC status':34,'Vendor UPC(s) found':22,'Last receipt vendor':26})
qi=hdr.index('Qty 008')+1; ci=hdr.index('Avg cost')+1; vi=hdr.index('Value 008 (avg)')+1
for r in range(2,ws.max_row+1):
    if ws.cell(r,qi).value is not None and ws.cell(r,2).value is not None:
        ws.cell(r,vi).value=f'={CL(qi)}{r}*N({CL(ci)}{r})'; ws.cell(r,vi).number_format='$#,##0.00'
pickle.dump(I8,open('i8.pkl','wb'))
# ---------- Nov vs Dec
nd=[]
allit=set(NOV)|{d['item'] for d in I8}
for it in allit:
    d=items.get(it); n=NOV.get(it)
    dq=d['q008'] if d else 0
    if n and d and (d['q008'] or d['lines008']): st='Same item (in both)'
    elif n: st='Gone — on 11-17, not on 12-07 in 008'
    else: st='New — on 12-07, not on 11-17'
    base=our(d) if d else ['','',n['name'],'','','','']
    if not d and n: base=['(not in 12-07 file)','',n['name'],'','','','']
    nd.append(base+[it,st,(n['q'] if n else 0),dq,dq-(n['q'] if n else 0),(round(n['v']/n['q'],2) if n and n['q'] else None),(d['cost'] if d else None),(n['name'] if n else ''),(d['name'].replace('\n',' ') if d else '')])
nd.sort(key=lambda r:(r[8],r[0],r[1],r[2]))
sheet(wb,'Nov vs Dec 008',OUR+['Item #','Status','Qty 008 11-17','Qty 008 12-07','Qty change','Avg cost 11-17','Avg cost 12-07','Name 11-17','Name 12-07'],nd,ourn=7,fmt=FMT)
cnt=collections.Counter(r[8] for r in nd); pc=collections.Counter()
for r in nd: pc[r[8]]+=r[11]
# ---------- UPC check
sheet(wb,'UPC check 008',OUR+['Item #','UPC (HK barcode)','Other HK barcodes','Vendor UPC(s)','Vendor match by','UPC status','Qty 008','Regular item #','Regular item UPC'],upcrows,ourn=7,fmt=FMT,widths={'Description':44,'UPC status':40,'Vendor UPC(s)':24})
ucnt=collections.Counter(r[12] for r in upcrows)
# ---------- raw tabs enriched
def enr(it,qty=True):
    d=items.get(str(it))
    if not d: return ['']*7+['']*6
    return our(d)+extra(d)
O=S['On hand list']; OI={h:i for i,h in enumerate(O[0])}
rr=[enr(r[OI['Item number']])+xrow(r,O[0]) for r in O[1:] if r and r[OI['Warehouse']]=='008' and str(r[OI['Item number']]) in items]
rr.sort(key=lambda r:(ORDER.index(r[0]) if r[0] in ORDER else 99,r[1],r[2]))
sheet(wb,'On hand list (008 lines)',OUR+EXTRA+O[0],rr,ourn=13,fmt=FMT)
n_ohl=len(rr); q_ohl=sum(r[13+OI['Physical inventory']] or 0 for r in rr)
for tab,ki,filt in [('Released Products',1,None),('Items by Category',0,None),('Items by barcode',0,None),('Price Groups',2,None)]:
    T=S[tab]; rr=[enr(r[ki])+xrow(r,T[0]) for r in T[1:] if r and r[ki] and isb(r[ki])]
    rr.sort(key=lambda r:(r[7]=='' or r[8] in (0,None),ORDER.index(r[0]) if r[0] in ORDER else 99,r[1],r[2]))
    sheet(wb,tab+' (beauty)',OUR+EXTRA+[h or '' for h in T[0]],rr,ourn=13,fmt=FMT)
    globals()['n_'+tab.split()[0]]=len(rr)
P=S['Purch Rec Log']; PI={h:i for i,h in enumerate(P[0]) if h}
rr=[]
for r in P[1:]:
    if not r or str(r[PI['Location']])!='008': continue
    it=re.sub(r'[A-Z]+$','',str(r[PI['Item number']]).strip())
    if not isb(it): continue
    rr.append(enr(it)+xrow(r,P[0]))
rr.sort(key=lambda r:str(r[13+PI['Date']]),reverse=True)
sheet(wb,'Purch Rec Log (008 beauty)',OUR+EXTRA+[h or '' for h in P[0]],rr,ourn=13,fmt=FMT)
n_prl=len(rr)
A=S['All Purchase Orders']
rr=[xrow(r,A[0]) for r in A[1:] if r and r[8]=='008' and r[1]=='FRAGRANCE']
sheet(wb,'Purchase Orders (008 fragrance)',A[0],rr,fmt=FMT)
n_po=len(rr)
# ---------- Summary
ws=wb.create_sheet('Summary',0)
L=[['HK D365 ON-HAND REPORT 12-07-2026 — WAREHOUSE 008 LAREDO — BEAUTY ONLY'],['Source: "D365 On hand Report (Formulas) 12072026.xlsb" (HK, emailed by rarbelaez@hkgdutyfree.com 12-07). Nov comparison: "Inventory aging 11-17.xlsx" (HK, 11-20). Only Main category = FRAGRANCE & BEAUTY; no liquor, tobacco, electronics, Samsung, watches, apparel.'],['Warehouse 008 only (site 008 also holds 011, 502, 503, T1 — excluded). Lines in several locations are added into one row per item.'],[],
['By section','Items','Pieces 008','Value 008 at avg cost']]
sec=collections.defaultdict(lambda:[0,0,0])
for d in I8:
    s=sec[d['section']]; s[0]+=1; s[1]+=d['q008']; s[2]+=d['q008']*(d['cost'] or 0)
for k in ORDER:
    if k in sec: L.append([k]+[round(x,2) for x in sec[k]])
L.append(['TOTAL',len(I8),sum(d['q008'] for d in I8),round(sum(d['q008']*(d['cost'] or 0) for d in I8),2)])
L+=[[],['Tie-out','Measured'],['008 beauty lines in HK file',n_ohl],['008 beauty pieces in HK file (sum of lines)',q_ohl],['Consolidated items',len(I8)],['Consolidated pieces',sum(d['q008'] for d in I8)],[],
['Nov 11-17 vs Dec 12-07 (warehouse 008, beauty)','Items','Qty change']]+[[k,v,pc[k]] for k,v in sorted(cnt.items())]+[[],['UPC status (008 items)','Items']]+[[k,v] for k,v in ucnt.most_common()]+[[],
['Tabs','Rows'],['Released Products (beauty)',n_Released],['Items by Category (beauty)',n_Items],['Price Groups (beauty)',n_Price],['Purch Rec Log (008 beauty)',n_prl],['Purchase Orders (008 fragrance)',n_po],[],
['Column notes'],['Green headers = our columns (Section, Brand, Description, Size, Type, Gender, Kind) + UPC, Qty 008, avg cost, last cost, last received, aging — added to every tab.'],['Avg cost = HK "Cost"; Last cost = HK "Purchase Price". Last received = latest of HK "Last received date" and Purch Rec Log receipts in 008. Aging = days from last received to 12-07-2026.'],['Section rules: HK category suffix (0320)=Men, (0323)=Unisex, none=Women; (W)/(M)/(U) in the product name wins; testers take the gender of the linked regular item.'],['Our list cash/credit = price on "My offer list 12-07-2026 v3" for items on that list.']]
for r in L: ws.append(r)
ws['A1'].font=Font(name='Arial',bold=True,size=14)
for r in ws.iter_rows():
    for c in r:
        if c.row>1: c.font=NF
        if isinstance(c.value,float) and c.column==4: c.number_format='$#,##0.00'
        elif isinstance(c.value,(int,float)): c.number_format='#,##0'
for r in range(1,ws.max_row+1):
    if ws.cell(r,2).value in ('Items','Measured','Rows') or ws.cell(r,1).value=='Column notes': 
        for c in range(1,5): ws.cell(r,c).font=BF
ws.column_dimensions['A'].width=60; ws.column_dimensions['B'].width=14; ws.column_dimensions['C'].width=14; ws.column_dimensions['D'].width=22
out='/mnt/user-data/outputs/12-09-2026-HK-ON-HAND-12-07-LAREDO-008-BEAUTY.xlsx'
wb.save(out); print('saved',out); print(cnt,pc); print(ucnt)
