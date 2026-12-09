import json,openpyxl,pickle,collections,re
L={l['id']:l for l in json.load(open('applists/lists.json'))['lists']}
lines=[]
for lid,l in L.items():
    if not l['is_current']: continue
    wb=openpyxl.load_workbook(f'applists/{lid}.xlsx',read_only=True); ws=wb['List with brand']
    for i,r in enumerate(ws.iter_rows(values_only=True)):
        if i<2: continue
        lines.append(dict(list_id=lid,vendor=l['vendor_name'],kind=l['kind'],list_date=l['list_date'],row=r[0],desc=str(r[1] or ''),upc=(str(r[2]).strip() if r[2] not in (None,'') else ''),sku=r[3],price=r[4],brand_read=r[5],match=r[6],item=r[7],item_brand=r[8]))
wb=openpyxl.load_workbook('applists/item-file.xlsx',read_only=True); ws=wb.worksheets[0]
it=list(ws.iter_rows(values_only=True)); H=it[0]
items=[dict(zip(H,r)) for r in it[1:]]
dn=collections.Counter(x['Item'] for x in items)
print('lines',len(lines),'items',len(items),'dup display names',sum(1 for k,v in dn.items() if v>1))
print(collections.Counter(x['match'] for x in lines))
print('lines with upc',sum(1 for x in lines if x['upc']))
pickle.dump((lines,items),open('parsed.pkl','wb'))
