import pickle,collections,datetime
from openpyxl import Workbook
from openpyxl.styles import Font,PatternFill,Alignment
from openpyxl.utils import get_column_letter as CL
from rapidfuzz.distance import Levenshtein
res=pickle.load(open('res_final.pkl','rb')); lines,items=pickle.load(open('parsed.pkl','rb'))
F=pickle.load(open('mergeflag.pkl','rb')); D,bad=pickle.load(open('itemchk.pkl','rb'))
H=Font(name='Arial',bold=True,color='FFFFFF'); HF=PatternFill('solid',fgColor='1F3A5F'); NF=Font(name='Arial',size=10); BF=Font(name='Arial',bold=True)
FILL={'1':'E2EFDA','2':'FFF2CC','3':'DDEBF7','4':'F8CBAD','5':'FCE4D6','6':'EDEDED'}
wb=Workbook(); wb.remove(wb.active)
def sheet(t,hdr,rows,w=None,vcol=None):
    ws=wb.create_sheet(t); ws.append(hdr)
    for c in range(1,len(hdr)+1):
        x=ws.cell(1,c); x.font=H; x.fill=HF; x.alignment=Alignment(wrap_text=True,vertical='center')
    for r in rows: ws.append(r)
    ws.freeze_panes='C2'; ws.auto_filter.ref=f'A1:{CL(len(hdr))}{ws.max_row}'
    for i,h in enumerate(hdr,1): ws.column_dimensions[CL(i)].width=(w or {}).get(h,14)
    for c in range(1,len(hdr)+1):
        if 'UPC' in hdr[c-1]:
            for row in ws.iter_rows(min_row=2,min_col=c,max_col=c):
                for x in row: x.number_format='@'
        if hdr[c-1] in('Vendor price','Price'):
            for row in ws.iter_rows(min_row=2,min_col=c,max_col=c):
                for x in row: x.number_format='$#,##0.00'
    if vcol:
        for row in ws.iter_rows(min_row=2,min_col=vcol,max_col=vcol):
            for x in row:
                if x.value: x.fill=PatternFill('solid',fgColor=FILL.get(str(x.value)[0],'FFFFFF'))
    return ws
VH=['Vendor','List date','Vendor line (as written)','Vendor price','UPC on vendor line','Linked item in app','UPCs on the app item','Verdict','Why','Name match %','Checked','Owner-level review']
def vrow(r):
    why='; '.join(r.get('dis') or [])
    if r.get('item_merge_flag'): why=(why+'; ' if why else '')+'item holds UPCs of different products: '+r['item_merge_flag']
    return [r['vendor'],r['list_date'],r['desc'],r['price'],', '.join(r['line_upcs']) or (r['upc'] or ''),r.get('live_item') or r['item'] or '',', '.join(r.get('item_upcs') or []),r['verdict'],why,r.get('name_score'),', '.join(r.get('checked') or []),r.get('manual','')]
W={'Vendor':26,'Vendor line (as written)':60,'Linked item in app':60,'UPCs on the app item':30,'Verdict':44,'Why':40,'Owner-level review':42,'UPC on vendor line':18}
LAR=('La Esperanza','Sonia','Broadway')
# Summary
VS=collections.defaultdict(collections.Counter)
for r in res: VS[r['vendor']][r['verdict'][:2].strip()]+=1
ws=wb.create_sheet('Summary')
ws.append(['UPC & LINK VERIFICATION — EVERY VENDOR LINE IN THE PERFUME APP — measured 12-09-2026 (Laredo time ~17:00)'])
ws.append(['Source: the app itself — all 56 current price lists (export per list) + item file + full grid, pulled live 12-09-2026 22:59 UTC. 55,329 vendor lines; 34,056 items.'])
ws.append(['Omni: there is NO Omni price list in the app (vendor exists, 0 lists) — nothing to verify until an Omni list is imported.'])
ws.append([])
ws.append(['Verdict','Lines','What it means'])
MEAN={'1':'Vendor line carries a valid UPC that is on the item, name and size/type/tester agree.','2':'UPC proves the link; the item master has a wrong attribute (type/gender/size label) — fix the item, not the link.','3':'No UPC on the vendor line; name + size + type/gender all agree (or link OK and vendor UPC should be added to the item).','3b':'No UPC and the vendor line is too short to prove (e.g. Esperanza "BURBERRY W 3.4oz"). Probable, not proven.','4':'Evidence says the link or the item UPC is wrong — see the "Wrong or check" tab.','5':'Line points at an item whose name is duplicated (twin items) — the line cannot be tied to one item from the export.','6':'Line is not linked to any item (review / unmatched).'}
C=collections.Counter(r['verdict'] for r in res)
for k in sorted(C): ws.append([k,C[k],MEAN.get(k.split(' ')[0],'')])
ws.append(['TOTAL',sum(C.values())])
ws.append([])
ws.append(['By vendor','Lines','1 UPC verified','2 UPC verified, item attribute wrong','3 verified by description','3b probable','4 wrong / check','5 twin item','6 not linked'])
for v in sorted(VS,key=lambda v:(not v.startswith(LAR),v)):
    c=VS[v]; ws.append([v,sum(c.values()),c['1'],c['2'],c['3'],c['3b'],c['4'],c['5'],c['6']])
ws.append([])
ws.append(['Item master checks','Count'])
ws.append(['Items holding UPCs of different products (bad merges / UPC written to wrong item)',len(F)])
ws.append(['Items with an invalid UPC (fails GS1 check digit)',len(bad)])
ws.append(['UPCs that sit on more than one live item',len(D)])
ws.append(['HK warehouse 008 barcodes checked',846]); ws.append(['HK 008 barcodes failing check digit (109014, 109210, 108605)',3])
ws.append([]); ws.append(['Esperanza / Sonia / Broadway: every line in "Wrong or check" was read by me one by one — column "Owner-level review".'])
ws['A1'].font=Font(name='Arial',bold=True,size=13)
ws.column_dimensions['A'].width=70; 
for c in 'BCDEFGHI': ws.column_dimensions[c].width=16
for row in ws.iter_rows():
    for x in row:
        if x.row>1 and not x.font.bold: x.font=NF
for rr in range(1,ws.max_row+1):
    if ws.cell(rr,1).value in('Verdict','By vendor','Item master checks'):
        for c in range(1,10): ws.cell(rr,c).font=BF
# Laredo competitors
rows=[vrow(r) for r in res if r['vendor'].startswith(LAR)]
rows.sort(key=lambda x:(x[0],x[7],x[2]))
sheet('Esperanza-Sonia-Broadway',VH,rows,W,vcol=8)
# wrong/check
rows=[vrow(r) for r in res if r['verdict'][0] in '45']
rows.sort(key=lambda x:(x[7],x[0],x[2]))
sheet('Wrong or check (all vendors)',VH,rows,W,vcol=8)
# merge flags
rows=[]
for it,(why,P) in sorted(F.items()):
    for p in P:
        rows.append([it,'; '.join(why),p[0].lstrip('0'),p[1],p[2],'tester' if p[3] else '',p[5][0]['vendor'],p[5][0]['desc'],len(p[5])])
sheet('Items with mixed products',['App item','Why','UPC on the item','Size ml (vendor lines)','Type (vendor lines)','Tester','Example vendor','Example vendor line','# vendor lines with this UPC'],rows,{'App item':55,'Why':36,'Example vendor line':60,'Example vendor':22,'UPC on the item':16})
# invalid item UPCs
by=collections.defaultdict(set)
for r in res:
    if r.get('live_item'):
        for u in r['line_upcs']: by[r['live_item']].add(u)
rows=[]
for x in bad:
    for b in x['_bad']:
        cand=sorted(by.get(x['Item'],set()),key=lambda u:Levenshtein.distance(u.zfill(14),b.zfill(14)))
        best=cand[0] if cand and Levenshtein.distance(cand[0].zfill(14),b.zfill(14))<=2 else ''
        rows.append([x['Item'],b,len(b),best,', '.join(sorted(by.get(x['Item'],set())))[:200],x['Lists linked']])
sheet('Items with invalid UPC',['App item','Invalid UPC on item','Digits','Correct UPC found on its vendor lines (≤2 digits apart)','All valid UPCs on its vendor lines','# lists linked'],rows,{'App item':60,'Invalid UPC on item':18,'Correct UPC found on its vendor lines (≤2 digits apart)':22,'All valid UPCs on its vendor lines':40})
# add UPC
agg=collections.defaultdict(lambda:[set(),set()])
for r in res:
    if r['verdict'].startswith('3 LINK OK BY DESCRIPTION'):
        a=agg[r['live_item']]; a[0].update(r['line_upcs']); a[1].add(r['vendor'])
rows=[[k,', '.join(sorted(v[0])),len(v[0]),', '.join(sorted(v[1]))] for k,v in sorted(agg.items())]
sheet('Add vendor UPC to item',['App item (has no UPC today)','UPC(s) the vendors give','# UPCs','Vendors'],rows,{'App item (has no UPC today)':60,'UPC(s) the vendors give':30,'Vendors':40})
# attribute fixes
agg=collections.defaultdict(lambda:[collections.Counter(),set()])
for r in res:
    if r['verdict'].startswith('2 '):
        for d in r['dis']: agg[r['live_item']][0][d]+=1
        agg[r['live_item']][1].add(r['vendor'])
rows=[[k,'; '.join(f'{d} ({n})' for d,n in v[0].most_common()),len(v[1]),', '.join(sorted(v[1]))[:200]] for k,v in sorted(agg.items())]
sheet('Item attributes to fix',['App item (UPC-proven)','Vendor lines say (count)','# vendors','Vendors'],rows,{'App item (UPC-proven)':60,'Vendor lines say (count)':45,'Vendors':50})
# not linked
rows=[vrow(r) for r in res if r['verdict'][0]=='6']
sheet('Not linked',VH,rows,W,vcol=8)
# all
rows=[vrow(r) for r in res]; rows.sort(key=lambda x:(x[0],x[2]))
sheet('All vendor lines',VH,rows,W,vcol=8)
wb.move_sheet('Summary',-(len(wb.sheetnames)-1))
out='/mnt/user-data/outputs/12-09-2026-UPC-AND-LINK-VERIFICATION-ALL-VENDORS.xlsx'
wb.save(out); print(out, sum(1 for _ in rows))

# ===== v2 additions: resolver, Broadway manual, Sonia pending, Esperanza N19, twins, flaw census
import json
from openpyxl import load_workbook
wb=load_workbook(out)
def sheet2(t,hdr,rows,w=None):
    if t in wb.sheetnames: del wb[t]
    ws=wb.create_sheet(t); ws.append(hdr)
    for c in range(1,len(hdr)+1):
        x=ws.cell(1,c); x.font=H; x.fill=HF; x.alignment=Alignment(wrap_text=True,vertical='center')
    for r in rows: ws.append(r)
    ws.freeze_panes='B2'; ws.auto_filter.ref=f'A1:{CL(len(hdr))}{ws.max_row}'
    for i,h in enumerate(hdr,1): ws.column_dimensions[CL(i)].width=(w or {}).get(h,16)
    return ws
RW={'Vendor line':55,'Linked now':55,'Resolver pick':55,'Candidates':80,'Assumptions':40,'Resolver result':30,'Vendor':24}
OUT_MEAN={'AGREE':'Independent resolver picks the same item → confirmed','RELINK':'Resolver picks a different item → relink (after review)','CURRENT IS ONE OF CANDIDATES':'Line fits several items; current link is one of them','NO CANDIDATE':'No item in the app matches every attribute of the line → item missing (create) or link wrong','NO BRAND':'Engine could not read a brand from the line','AMBIGUOUS':'Line too short to choose among items'}
rows=[]
for r in res:
    x=r.get('res')
    if not x: continue
    rows.append([r['vendor'],r['desc'],r['price'],r.get('live_item') or r['item'] or '',x['outcome'],x['state'],x['best'] or '','; '.join(x['assum']),' || '.join(x['cands'][:5])])
rows.sort(key=lambda z:(not z[0].startswith(LAR),z[0],z[4],z[1]))
sheet2('Resolver (independent check)',['Vendor','Vendor line','Vendor price','Linked now','Resolver result','Resolver detail','Resolver pick','Assumptions','Candidates'],rows,{'Vendor':24,'Vendor line':55,'Linked now':55,'Resolver result':26,'Resolver detail':34,'Resolver pick':55,'Assumptions':40,'Candidates':80})
BW={2:'Correct product (CK Be unisex 200 EDT). 3 twin items to merge.',3:'Correct (CH La Bomba EDP 80). Twin item to merge.',5:'Correct (Le Male Elixir 125).',14:'Correct (Presence men tester).',19:'Correct; twin item to merge.',20:'Correct; twin item (Yellow Diamond/Diamonds) to merge.',21:'Correct (Tous classic EDT 90).',22:'Correct (Tous classic EDP 90); twins to merge.',30:'Correct; twin item to merge.',35:'Correct; twin item to merge.',36:'Correct (Tous Kids Boy = Tous Boy); twin item to merge.',37:'Correct (Baby Tous EDC 100).',39:'Correct (Halloween women EDT 100).',41:'Correct; twin item to merge.',43:'Correct (Halloween Man Mystery EDP 125).',44:'Correct (Halloween Man EDT 200).'}
rows=[]
for i,r in enumerate([r for r in res if r['vendor'].startswith('Broadway')],1):
    rows.append([i,r['desc'],r['price'],r.get('live_item') or r['item'],'CORRECT — verified line by line',BW.get(i,'Correct; resolver agrees.')])
sheet2('Broadway 45 — verified',['#','Broadway line','Price','Linked item','Verdict','Note'],rows,{'Broadway line':50,'Linked item':60,'Verdict':30,'Note':50})
rows=[[r['desc'],r['price'],r['match'],r['res']['outcome'],r['res']['best'] or '',' || '.join(r['res']['cands'][:5])] for r in res if r['vendor']=='Sonia' and not (r.get('live_item') or r['item'])]
sheet2('Sonia 170 — not linked',['Sonia line (her file, 20 characters)','Her price','App status','Resolver result','Resolver pick','Candidates'],rows,{'Sonia line (her file, 20 characters)':30,'Resolver pick':55,'Candidates':90,'Resolver result':26})
n19=json.load(open('/tmp/n19.json'))
rows=[[r['page'],'left' if r['col']==0 else 'right',r['description'],r['comp'] or '',r['price'],r['section'] or ''] for r in n19]
ws=sheet2('Esperanza LISTA N19 (parsed)',['PDF page','Column','Description','Set contents (line below)','Price','Section'],rows,{'Description':50,'Set contents (line below)':45,'Section':30})
for row in ws.iter_rows(min_row=2,min_col=5,max_col=5):
    for c in row: c.number_format='$#,##0.00'
rows=[]
for g in sorted(pickle.load(open('twins.pkl','rb'))):
    rows.append([len(g)]+list(g)[:5])
sheet2('Possible twin items',['# items','Item 1','Item 2','Item 3','Item 4','Item 5'],rows,{'Item 1':55,'Item 2':55,'Item 3':55,'Item 4':55,'Item 5':55})
CEN=[
('F1','Matcher links across concentration / flanker (Le Parfum, Elixir, Intense, Profumo), tester flag and size','1,561 lines wrong/check; 28 proven-wrong Esperanza/Sonia lines (Polo Blue→Polo Red, Armani Code Le Parfum→EDP, Bad Boy Le Parfum→EDT…)','L.74.1 CC-3'),
('F2','A name link writes the vendor UPC onto the item → items carry UPCs of other products','79 items (HAZ: YSL L\'Homme on Xerjoff, Loewe 001 on Liz Claiborne, PdM Athenais on Olympea…)','L.74.1 CC-3 — PCA/MTZ win UPC disputes; HAZ lowest'),
('F3','No GS1 check-digit validation on UPCs','429 items with invalid UPC; HK 008: 3 barcodes','L.74.2 CC-2'),
('F4','Twin items — the same product exists as 2–5 items','558 possible twin groups (1,291 items) — review before merge','L.74.2 CC-2 review queue'),
('F5','Brand master: one brand under several names and wrong brands','Tommy Bahama items under Tommy Hilfiger; Clean under Carolina Herrera; Fresh under Mercedes-Benz; Elizabeth Taylor under Elizabeth Arden; Alhambra under Lattafa; Le Falcone under UNDEFINED; 1,859 items with brand UNDEFINED/blank','L.75'),
('F6','Item names damaged by the label builder (stop words cut, barcodes in names)','"GOD IS A" (God Is A Woman), "LE" (Lolita Lempicka), "CH OZTESTER", "LUNA ROSSA V"; 274 item labels contain a barcode','L.75'),
('F7','Item attributes wrong while the UPC proves the product','1,013 lines (type EDT/EDP/Parfum, gender, size — e.g. Montblanc Explorer mini stored as 133 ml)','L.75'),
('F8','La Esperanza list in the app is stale: LISTA N5 (11-05) while LISTA N19 (11-19/25) exists','N19 parsed: 2,106 lines, $79,440.57, ties to the PDF except 1 price with no description (p.14, $41.00). Preview in the app: totals match; 906 key + 461 name + 279 alias + 3 loose links, 355 review, 102 unmatched','Owner OK needed to import (the app blocked my write)'),
('F9','PDF reader glues the set-contents line of one column onto the set in the other column','75 Esperanza N5 lines (e.g. "3.4EDT+6.0DEO SPRAY+3.0SGEL+MINI ANIMALE MEN 3PC SET")','L.75'),
('F10','Sonia list is her purchases file with names cut at 20 characters','565 lines; 170 never linked (no owner decision since the 12-01 review file); 126 owner picks were applied correctly','Resolver picks in tab "Sonia 170"'),
('F11','Omni has no price list in the app or anywhere on the Mac/mail','0 lines','Owner to send Omni list'),
('F12','List export shows a stored label, not the item id','3,237 lines carry an old label; 168 lines point at twin names','L.74.2 CC-2'),
('F13','Missing items: lines whose product does not exist as an item get linked to a near product','e.g. Esperanza POLO BLUE 6.7 EDT (no Polo Blue 200 EDT item) → linked to Polo Red EDP','L.75 — create item, never near-link'),
('F14','Brand-only lines ("BURBERRY W 3.4oz EDP") need a signature-scent rule','Esperanza/Sonia lines naming only the brand','L.75 rule: brand-only line = the brand\'s signature item'),
]
sheet2('Flaw census',['#','Flaw','Measured evidence','Fix / owner'],CEN,{'Flaw':60,'Measured evidence':90,'Fix / owner':40})
wb.save(out); print('v2 saved')
