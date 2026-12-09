import openpyxl
src=open('orders.py').read(); exec(src[:src.index("g=build(")])
from openpyxl.utils import get_column_letter as CL
def cost_of(desc_en):
    d=[x for x in info.values() if str(x.get('desc_en') or x['desc']).strip()==desc_en][0]
    o=oh.get(d['it']) if d['it'] else None
    num=lambda x: x if isinstance(x,(int,float)) else None
    return (num(o['cost']) if o else None), (num(o['pp']) if o else None), (o['qty'] if o else None), d['it'], (o['cat'] if o else '')
GRN=PatternFill('solid',fgColor='E2EFDA')
def ib(fn,title,lines):
    wb=openpyxl.Workbook(); ws=wb.active; ws.title='Cost & margin'
    ws['A1']=title; ws['A1'].font=T
    ws['A2']='INTERNAL — do not send to customer. Avg cost = HK On Hand report 12-07-2026 (Cost column). Price = credit list 12-07-2026.'; ws['A2'].font=Font(name='Arial',size=10,italic=True,color='C00000')
    hdr=['#','UPC','Description','HK item #','Qty ordered','Available 008','HK qty all warehouses','Unit price USD','Avg cost USD','Last cost USD','Profit / pc (avg)','Margin % (avg cost)','Margin % (last cost)','Markup % (avg)','Line sales','Line cost (avg)','Line profit (avg)','Ships today (pcs)','Sales shipping today','Profit shipping today']
    r=4
    for i,h in enumerate(hdr,1):
        c=ws.cell(r,i,h); c.font=HW; c.fill=HF; c.alignment=Alignment(wrap_text=True,vertical='center',horizontal='center'); c.border=BOX
    ws.row_dimensions[r].height=42; f=r+1
    for n,l in enumerate(lines,1):
        r+=1; cost,last_,qall,it,cat=cost_of(l['desc'])
        v=[n,l['upc'],l['desc'],it or '',l['qty'],l['avail'],qall,l['price'],cost,last_,
           f'=IF(I{r}="","",H{r}-I{r})',f'=IF(I{r}="","",(H{r}-I{r})/H{r})',f'=IF(J{r}="","",(H{r}-J{r})/H{r})',f'=IF(OR(I{r}="",I{r}=0),"",(H{r}-I{r})/I{r})',
           f'=E{r}*H{r}',f'=IF(I{r}="","",E{r}*I{r})',f'=IF(I{r}="","",O{r}-P{r})',f'=MIN(E{r},F{r})',f'=R{r}*H{r}',f'=IF(I{r}="","",R{r}*(H{r}-I{r}))']
        for i,x in enumerate(v,1):
            c=ws.cell(r,i,x); c.font=A; c.border=BOX
        ws.cell(r,2).number_format='@'
        for col in 'HIJKOPQST': ws[f'{col}{r}'].number_format='$#,##0.00;[Red]-$#,##0.00'
        for col in 'LMN': ws[f'{col}{r}'].number_format='0.0%;[Red]-0.0%'
        if cost==0: ws[f'I{r}'].fill=YEL; ws[f'J{r}'].fill=YEL
        if '11-17' in cat: ws[f'I{r}'].fill=YEL
        if l['avail']==0:
            for col in 'EFR': ws[f'{col}{r}'].fill=RED
    last=r; r+=1
    ws.cell(r,3,'TOTAL').font=B
    for col in 'EOPQRST':
        ws[f'{col}{r}']=f'=SUM({col}{f}:{col}{last})'; ws[f'{col}{r}'].font=B
        if col not in 'ER': ws[f'{col}{r}'].number_format='$#,##0.00;[Red]-$#,##0.00'
    ws[f'L{r}']=f'=IFERROR(Q{r}/O{r},"")'; ws[f'L{r}'].number_format='0.0%'; ws[f'L{r}'].font=B
    ws[f'M{r}']=f'=IFERROR((O{r}-SUMPRODUCT(E{f}:E{last},J{f}:J{last}))/O{r},"")'; ws[f'M{r}'].number_format='0.0%'; ws[f'M{r}'].font=B
    ws[f'N{r}']=f'=IFERROR(Q{r}/P{r},"")'; ws[f'N{r}'].number_format='0.0%'; ws[f'N{r}'].font=B
    r+=1
    ws.cell(r,3,'Margin on what ships today (avg cost)').font=B
    ws[f'L{r}']=f'=IFERROR(T{r-1}/S{r-1},"")'; ws[f'L{r}'].number_format='0.0%'; ws[f'L{r}'].font=B
    r+=2
    for t in ['Avg cost = HK On Hand 12-07 "Cost"; last cost = HK "Purchase Price". Margin = profit / price; markup = profit / cost.','Yellow cost = HK carries the item at $0 (tester) or cost taken from the 11-17 inventory (sold out by 12-07). Red qty = 0 in Laredo 008.']:
        ws.cell(r,1,t).font=A; r+=1
    for i,w in enumerate([5,15,50,10,9,9,11,10,10,10,10,10,10,9,11,11,11,10,12,12],1): ws.column_dimensions[CL(i)].width=w
    ws.freeze_panes='D5'
    wb.save(fn)
ib('/mnt/user-data/outputs/12-08-2026-INTERNAL-COST-MARGIN-GUERECA-ORDER.xlsx','Guereca — Multimarcas Advantage — order 12-04-2026 — cost & margin',G)
ib('/mnt/user-data/outputs/12-08-2026-INTERNAL-COST-MARGIN-TRUJILLO-SONIA-ORDER.xlsx','Javier Trujillo / Sonia Pichardo — order 12-07-2026 — cost & margin',J)
