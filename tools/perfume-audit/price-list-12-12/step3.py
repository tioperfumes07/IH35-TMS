import openpyxl,json,copy,re,collections,shutil
from openpyxl.styles import PatternFill,Font,Alignment
from openpyxl.comments import Comment
out=json.load(open('step2.json'))
YEL=PatternFill('solid',fgColor='FFF2CC'); 
def norm(s): return ' '.join(str(s or '').upper().split())
def es(d):
  d=norm(d); d=re.sub(r'\bWOMAN\b','MUJER',d); d=re.sub(r'\bMAN\b','HOMBRE',d); return d
key=lambda upc,d: (str(upc or ''),norm(d))
idx={}; idx_es={}
for o in out: idx.setdefault(key(o['upc'],o['desc']),o); idx_es.setdefault(key(o['upc'],es(o['desc'])),o)
def verified(o):
  v={}
  for k in ['esp','bway','sonia']:
    ps=[x['price'] for x in o['ver'][k]['ok'] if x['price'] and 0.5*o['new_cash']<=x['price']<=2.5*o['new_cash']] if o['new_cash'] else []
    v[k]=min(ps) if ps else None
  return v
def tier(p): return 0.5 if p<20 else 0.75 if p<40 else 1.0
def build(src,dst,date_txt_from,date_txt_to):
  wb=openpyxl.load_workbook(src)
  stats=collections.Counter()
  if 'Comparison 12-07-2026' in wb.sheetnames:
    ws=wb['Comparison 12-07-2026']; ws.title='Comparison 12-12-2026'
    h=[c.value for c in ws[1]]; col={v:i+1 for i,v in enumerate(h)}
    nc=ws.max_column+1; ws.cell(1,nc,'Correction 12-12-2026').font=Font(bold=True)
    for r in range(2,ws.max_row+1):
      o=idx.get(key(ws.cell(r,col['UPC']).value,ws.cell(r,col['Description']).value))
      if not o or o['cash'] is None: continue
      for f,val in [('NEW CASH',o['new_cash']),('NEW CREDIT',o['new_credit'])]:
        c=ws.cell(r,col[f])
        if c.value is None or abs((c.value or 0)-val)>0.004: c.value=val; c.fill=YEL; stats['comparison '+f]+=1
      v=verified(o)
      for f,k in [('La Esperanza','esp'),('Broadway','bway'),('Omni (Sonia)','sonia')]:
        c=ws.cell(r,col[f])
        if (c.value or None)!=v[k]: c.value=v[k]; c.fill=YEL
      lo=min([x for x in v.values() if x] or [None]) if any(v.values()) else None
      ws.cell(r,col['Lowest in Laredo']).value=lo
      note=' | '.join(o['why']+o['flags'])
      if note: ws.cell(r,nc,note).alignment=Alignment(wrap_text=False)
  engdesc={r:(wb['Offer'].cell(r,2).value,wb['Offer'].cell(r,3).value) for r in range(1,wb['Offer'].max_row+1)}
  for t,which,lang in [('Offer','new_cash','en'),('Credit List','new_credit','en'),('Oferta - Español','new_cash','es'),('Lista Crédito - Español','new_credit','es')]:
    if t not in wb.sheetnames: continue
    ws=wb[t]
    for r in range(1,4):
      c=ws.cell(r,1)
      if isinstance(c.value,str): c.value=c.value.replace(date_txt_from[0],date_txt_to[0]).replace(date_txt_from[1],date_txt_to[1])
    for r in range(6,ws.max_row+1):
      d=ws.cell(r,3).value
      if not d: continue
      if lang=='es':
        eu,ed=engdesc.get(r,(None,None))
        o=idx.get(key(eu,ed)) if eu==ws.cell(r,2).value else None
      else:
        o=idx.get(key(ws.cell(r,2).value,d)) or idx.get(('',norm(d)))
      if not o and lang=='en':
        # fallback: match by description only
        cand=[x for x in out if (norm(x['desc']) if lang=='en' else es(x['desc']))==norm(d)]
        o=cand[0] if len(cand)==1 else None
      if not o or o['cash'] is None: stats[t+' unmatched']+=1; continue
      c=ws.cell(r,8); val=o[which]
      if c.value is None or abs(float(c.value)-val)>0.004: c.value=val; c.fill=YEL; stats[t+' changed']+=1
      stats[t+' rows']+=1
  rowof={}
  for r in range(6,wb['Offer'].max_row+1):
    k=key(wb['Offer'].cell(r,2).value,wb['Offer'].cell(r,3).value)
    rowof.setdefault(k,r)
  # cheaper-than tabs rebuilt
  for t,lang in [('Cheaper than Laredo','en'),('Más barato que Laredo','es')]:
    if t not in wb.sheetnames: continue
    ws=wb[t]
    for r in range(1,3):
      c=ws.cell(r,1)
      if isinstance(c.value,str): c.value=c.value.replace(date_txt_from[0],date_txt_to[0]).replace(date_txt_from[1],date_txt_to[1])
    tmpl=[copy.copy(c._style) for c in ws[5]]
    ws.delete_rows(5,ws.max_row)
    r=5
    for o in out:
      if o['cash'] is None: continue
      v=verified(o); lo=[x for x in v.values() if x]
      if not lo or not (o['new_cash']<min(lo)-0.004): continue
      if o['new_credit']<=o['new_cash']: continue
      sec=o['section'] if lang=='en' else {'MAN REGULAR':'HOMBRE REGULAR','WOMAN REGULAR':'DAMA REGULAR','TESTER MAN':'TESTER HOMBRE','TESTER WOMAN':'TESTER DAMA'}.get(o['section'],o['section']); d=o['desc'] if lang=='en' else es(o['desc'])
      a=ws.cell
      orow=rowof.get(key(o['upc'],o['desc'])); src=wb['Offer' if lang=='en' else 'Oferta - Español']
      br,sz,ty,ge=(src.cell(orow,1).value,src.cell(orow,4).value,src.cell(orow,5).value,src.cell(orow,6).value) if orow else (o['brand'],None,None,None)
      if orow: d=src.cell(orow,3).value
      vals=[sec,br,o['upc'],d,sz,ty,ge,o['qty'],o['new_credit'],v['esp'],v['bway'],v['sonia'],min(lo),f'=M{r}-I{r}',f'=IF(M{r}=0,"",(M{r}-I{r})/M{r})',o['new_cash'],f'=I{r}-P{r}']
      for j,val in enumerate(vals): 
        cc=ws.cell(r,j+1,val); cc._style=copy.copy(tmpl[j]) if j<len(tmpl) else cc._style
      r+=1
    stats[t+' rows']=r-5
  sm=wb[wb.sheetnames[0]]
  sm.insert_rows(1,3)
  sm['A1']='CORRECTED 12-12-2026: every Laredo comparison re-checked item by item (size, tester, set, EDT/EDP, gender, name) against the current La Esperanza N19, Sonia and Broadway lines. Changed cells are yellow; see tabs Corrections and To check.'
  sm['A1'].font=Font(bold=True,color='C00000')
  sm['A2']='Cash prices changed'; sm['B2']=sum(1 for o in out if o['cash'] is not None and abs(o['new_cash']-o['cash'])>0.004)
  sm['A3']='Credit prices changed'; sm['B3']=sum(1 for o in out if o['cash'] is not None and abs(o['new_credit']-o['credit'])>0.004)
  # corrections tab
  ws=wb.create_sheet('Corrections 12-12-2026',1)
  ws.append(['CORRECTIONS 12-12-2026 — every price on the 12-07 list re-checked against the competitor lines that are really the same item'])
  ws.append(['Rule: regular = lowest of La Esperanza / Sonia / Broadway for the SAME item, never above your price, never below your avg cost (rounded up to $0.25); testers 10% under; credit = cash + $0.50 under $20, +$0.75 $20–39.99, +$1.00 $40+ ONLY where your cash is lower than Laredo; items lowered to match stay credit = cash.'])
  ws.append([])
  ws.append(['Section','Brand','UPC','Description','Qty 008','Cash 12-07','NEW CASH','Credit 12-07','NEW CREDIT','Avg cost','La Esperanza (verified)','Sonia (verified)','Broadway (verified)','Why'])
  for c in ws[4]: c.font=Font(bold=True,color='FFFFFF'); c.fill=PatternFill('solid',fgColor='1F3864')
  ws['A1'].font=Font(bold=True,size=13)
  for o in out:
    if o['cash'] is None: continue
    if abs(o['new_cash']-o['cash'])<0.005 and abs(o['new_credit']-o['credit'])<0.005: continue
    v=verified(o)
    lim=[f for f in o['flags'] if 'limited' in f]
    why=' | '.join(o['why']) or (('Only the regular bottle is on the Laredo lists (yours is a limited / year edition) — credit = cash') if lim else None) or (lambda lo: (f"Your cash is lower than Laredo for the same item (lowest {lo}) — credit +tier" if o['new_credit']>o['credit'] else f"Laredo sells the same item at or below your price (lowest {lo}) — credit = cash" if lo!='none' else "No Laredo competitor sells the same item — credit = cash"))(', '.join(f"{n} ${p:.2f}" for n,p in [('La Esperanza',v['esp']),('Sonia',v['sonia']),('Broadway',v['bway'])] if p) or 'none')
    ws.append([o['section'],o['brand'],o['upc'],o['desc'],o['qty'],o['cash'],o['new_cash'],o['credit'],o['new_credit'],o['hk_cost'],v['esp'],v['sonia'],v['bway'],why])
  ws2=wb.create_sheet('To check 12-12-2026',2)
  ws2.append(['ITEMS TO CHECK — not changed, needs your eye']); ws2['A1'].font=Font(bold=True,size=13)
  ws2.append(['Section','Brand','UPC','Description','Qty 008','Cash','Credit','Avg cost','What to check'])
  for c in ws2[2]: c.font=Font(bold=True,color='FFFFFF'); c.fill=PatternFill('solid',fgColor='1F3864')
  for o in out:
    if o['flags'] and o['cash'] is not None: ws2.append([o['section'],o['brand'],o['upc'],o['desc'],o['qty'],o['new_cash'],o['new_credit'],o['hk_cost'],' | '.join(o['flags'])])
  for w,(a,b) in [(ws,('D',55)),(ws,('N',110)),(ws2,('D',55)),(ws2,('I',130))]: w.column_dimensions[a].width=b
  for w in (ws,ws2):
    for row in w.iter_rows(min_row=3):
      for c in row:
        if isinstance(c.value,float): c.number_format='$#,##0.00'
    w.freeze_panes='A5' if w is ws else 'A3'
  vl=json.load(open('step5_vendorlinks.json'))
  ws3=wb.create_sheet('Vendor links to fix',3)
  ws3.append(['VENDOR LINES LINKED TO YOUR ITEMS THAT ARE A DIFFERENT PRODUCT (tester vs retail, EDT vs EDP, other fragrance) — prices on this list are NOT based on them; being unlinked in the app (CC-2 round 107.1)']); ws3['A1'].font=Font(bold=True,size=12)
  ws3.append(['Your item','Vendor','Vendor line','Vendor price','Problem'])
  for c in ws3[2]: c.font=Font(bold=True,color='FFFFFF'); c.fill=PatternFill('solid',fgColor='1F3864')
  for x in vl:
    if x['cls']=='WRONG_brand' and x['vendor']=='FRAG SECRET': continue
    if x['my'].startswith('MB COLLECTION PATCHOULI'): continue
    ws3.append([x['my'],x['vendor'],x['line'],x['price'],x['cls'].replace('WRONG_','').replace('_',' ')])
  ws3.column_dimensions['A'].width=50; ws3.column_dimensions['C'].width=55
  wb.save(dst); return stats
P='../../../Desktop/HK-Price Lists/My lists and price reviews/'
s1=build(P+'12-07-2026-PRICE LIST - UPDATED.xlsx','/tmp/pl.xlsx',('December 7, 2026','7 de diciembre de 2026'),('December 12, 2026','12 de diciembre de 2026'))
print(s1)
s2=build(P+'12-07-2026-LISTA DE PRECIOS - ACTUALIZADA.xlsx','/tmp/lp.xlsx',('December 3, 2026','3 de diciembre de 2026'),('December 12, 2026','12 de diciembre de 2026'))
print(s2)
