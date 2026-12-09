import pickle,re,collections,datetime
S=pickle.load(open('S.pkl','rb'))
RD=datetime.date(2026,12,7)
def xd(v):
    if isinstance(v,(int,float)) and v>20000: return datetime.date(1899,12,30)+datetime.timedelta(days=int(v))
    return None
def num(v): return v if isinstance(v,(int,float)) else 0
# ---- category
IC={r[0]:(r[1],r[2]) for r in S['Items by Category'][1:] if r and r[0]}
oh=S['On hand list']; H=oh[0]; I={h:i for i,h in enumerate(H)}
BEAUTY='FRAGRANCE & BEAUTY'
# released products
RP={}
rh=S['Released Products'][0]; RI={h:i for i,h in enumerate(rh) if h}
for r in S['Released Products'][1:]:
    if r and r[1]: RP[str(r[1])]=r
items={}
def get(it):
    if it not in items:
        items[it]=dict(item=it,brand='',model='',name='',category='',main='',barcodes=[],p10=None,p20=None,p30=None,p40=None,pp=None,cost=None,sp=None,vendor='',
                       q008=0.0,avail008=0.0,onorder008=0.0,qall=0.0,locs008=[],lr008=None,lrany=None,lines008=0)
    return items[it]
for r in oh[1:]:
    if not r or not r[I['Item number']]: continue
    it=str(r[I['Item number']])
    main=r[I['Main category']] or (IC.get(it,('',''))[1])
    if main!=BEAUTY: continue
    d=get(it)
    for k,c in [('brand','Brand'),('model','Model'),('name','Product name'),('category','Category'),('main','Main category'),('vendor','Vendor Account')]:
        if not d[k] and r[I[c]]: d[k]=str(r[I[c]]).strip()
    for k,c in [('p10','Price 10'),('p20','Price 20'),('p30','Price 30'),('p40','Price 40'),('pp','Purchase Price'),('cost','Cost'),('sp','Sales Price')]:
        if d[k] is None and isinstance(r[I[c]],(int,float)): d[k]=r[I[c]]
    bc=str(r[I['Barcode']] or '').strip()
    if bc and bc not in d['barcodes']: d['barcodes'].append(bc)
    q=num(r[I['Physical inventory']]); d['qall']+=q
    lr=xd(r[I['Last received date']])
    if lr and (not d['lrany'] or lr>d['lrany']): d['lrany']=lr
    if r[I['Warehouse']]=='008':
        d['q008']+=q; d['avail008']+=num(r[I['Available physical']]); d['onorder008']+=num(r[I['On order']]); d['lines008']+=1
        d['locs008'].append(str(r[I['Location']]))
        if lr and (not d['lr008'] or lr>d['lr008']): d['lr008']=lr
# beauty items with no on-hand line (Items by Category) -> from released products
for it,(cat,main) in IC.items():
    if main==BEAUTY and str(it) not in items:
        d=get(str(it)); d['category']=cat; d['main']=main
        rp=RP.get(str(it))
        if rp: d['name']=str(rp[RI['Product name']] or ''); d['sp']=rp[RI['Price']]
# barcodes tab
BCT=collections.defaultdict(list)
for r in S['Items by barcode'][1:]:
    if r and r[0]: BCT[str(r[0])].append(str(r[1]).strip())
for it,d in items.items():
    for b in BCT.get(it,[]):
        if b and b not in d['barcodes']: d['barcodes'].append(b)
# purch rec log
ph=S['Purch Rec Log'][0]; PI={h:i for i,h in enumerate(ph) if h}
plog=collections.defaultdict(lambda:dict(lr=None,lr008=None,q008=0,vendor='',price=None,po=''))
for r in S['Purch Rec Log'][1:]:
    if not r or not r[PI['Item number']]: continue
    it=re.sub(r'[A-Z]+$','',str(r[PI['Item number']]).strip())
    if it not in items: continue
    dt=xd(r[PI['Date Physical']]) or xd(r[PI['Date']])
    if not dt: continue
    L=plog[it]
    if not L['lr'] or dt>L['lr']: L['lr']=dt
    if str(r[PI['Location']])=='008':
        if not L['lr008'] or dt>L['lr008']: L['lr008']=dt; L['q008']=num(r[PI['Received']]); L['vendor']=r[PI['Name']]; L['price']=r[PI['Purch Price']]; L['po']=r[PI['Purchase order']]
        elif dt==L['lr008']: L['q008']+=num(r[PI['Received']])
for it,d in items.items():
    L=plog.get(it)
    if L:
        if L['lr'] and (not d['lrany'] or L['lr']>d['lrany']): d['lrany']=L['lr']
        if L['lr008'] and (not d['lr008'] or L['lr008']>d['lr008']): d['lr008']=L['lr008']
        d['lastrec_q008']=L['q008']; d['lastrec_vendor']=L['vendor']; d['lastrec_price']=L['price']; d['lastrec_po']=L['po']
# ---- parsing
GEN={'W':'Women','M':'Men','U':'Unisex'}
def parse(d):
    n=d['name'].upper().replace('\n',' ')
    cat=d['category'].upper().strip()
    m=re.search(r'(\d+(?:[.,]\d+)?)\s*ML',n)
    size=float(m.group(1).replace(',','.')) if m else None
    if size is None:
        m=re.search(r'(\d+(?:\.\d+)?)\s*OZ',n)
        if m: size=round(float(m.group(1))*29.5735)
    t=None
    for k,v in [('EXTRAIT','Extrait'),('ELIXIR','Elixir'),('PARFUM','Parfum'),('EDP','EDP'),('EAU DE PARFUM','EDP'),('EDT','EDT'),('EAU DE TOILETTE','EDT'),('EDC','EDC'),('COLOGNE','Cologne'),('BODY MIST','Body mist'),('MIST','Body mist'),('LOTION','Body lotion'),('SHOWER GEL','Shower gel'),('DEO','Deodorant')]:
        if re.search(r'\b'+k+r'\b',n): t=v; break
    if not t and cat.startswith(('EDP','EDT','EDC','PARFUM')): t=re.sub(r'\(.*','',cat).strip()
    tag=' '.join(re.findall(r'\(([A-Z]{1,4})\)',n.replace(' ','')))+' '
    g=None
    mm=re.findall(r'\((W|M|U)(T|S|NP|T\)\(NP)?\)?',n.replace(' ',''))
    for x in re.findall(r'\(([WMU])[A-Z]*\)',n.replace(' ','')):
        g=x; break
    if not g:
        if '(0320)' in cat: g='M'
        elif '(0323)' in cat: g='U'
        elif re.search(r'\b(POUR HOMME|HOMME|FOR MEN|MEN|MAN|HIM|UOMO)\b',n): g='M'
        elif re.search(r'\b(WOMEN|WOMAN|FEMME|HER|DONNA|LADY)\b',n): g='W'
        elif not cat.startswith('TESTERS'): g='W'
    base=re.sub(r'\(.*','',cat).strip()
    if 'BLOTTER' in n: kind='Blotter & other'
    elif base=='TESTERS' or re.search(r'\((W|M|U)?T\)',n.replace(' ','')): kind='Tester'
    elif base.startswith('SETS') or ' SET' in n: kind='Set'
    elif base.startswith('MINIS'): kind='Sample' if re.search(r'SAMPLE|VIAL|\(.?S\)',n) else 'Mini'
    elif base.startswith(('GIFT WITH','GWPS')) or 'GWP' in n: kind='Gift with purchase'
    elif base.startswith('BODY'): kind='Body product'
    elif base in ('EDP','EDT','EDC','PARFUM','COLOGNE'): kind='Regular'
    elif base=='LIQUEUR': kind='Blotter & other'
    else: kind='Cosmetic & skin care'
    if kind=='Regular' and t in ('Body mist','Body lotion','Shower gel','Deodorant'): kind='Body product'
    desc=re.sub(r'\s*\((W|M|U|WT|MT|UT|T|WS|MS|S|WNP|NP|MNP|UNP)\)\s*',' ',d['name'].replace('\n',' '),flags=re.I)
    desc=re.sub(r'\s+NP\s*$','',desc).strip(); desc=re.sub(r'\s{2,}',' ',desc)
    d.update(size=size,type=t,gender=g,kind=kind,desc=desc)
for d in items.values(): parse(d)
# tester gender from regular
regs=collections.defaultdict(list)
def key(d): return re.sub(r'[^A-Z0-9]','',re.sub(r'\b(TESTER|EDP|EDT|PARFUM)\b','',d['desc'].upper()))
for d in items.values():
    if d['kind']=='Regular': regs[(key(d),d['size'])].append(d)
for d in items.values():
    if d['kind']=='Tester':
        cand=regs.get((key(d),d['size']))
        if cand:
            c=max(cand,key=lambda x:x['q008']); d['regular']=c['item']
            if not d['gender']: d['gender']=c['gender']
        if not d['gender']: d['gender']='W'; d['gender_src']='default'
def section(d):
    g=GEN.get(d['gender'] or 'W','Women'); k=d['kind']
    if k=='Regular': return g
    if k=='Tester': return 'Tester '+g
    if k=='Set': return 'Set '+g
    if k in ('Mini','Sample'): return 'Minis & samples'
    if k=='Gift with purchase': return 'Gift with purchase'
    if k=='Body product': return 'Body products'
    if k=='Cosmetic & skin care': return 'Cosmetics & skin care'
    return 'Blotters & other'
for d in items.values():
    d['section']=section(d)
    lr=d['lr008'] or d['lrany']; d['aging']=(RD-lr).days if lr else None
pickle.dump(items,open('items.pkl','wb'))
i8=[d for d in items.values() if d['q008']!=0 or d['lines008']]
print('beauty items',len(items),'008 items',len(i8),'q008',sum(d['q008'] for d in i8))
print(collections.Counter(d['section'] for d in i8).most_common())
print('008 items no barcode',sum(1 for d in i8 if not d['barcodes']),'no last rec',sum(1 for d in i8 if not (d['lr008'] or d['lrany'])),'no size',sum(1 for d in i8 if not d['size'] and d['kind'] in('Regular','Tester')),'tester default gender',sum(1 for d in i8 if d.get('gender_src')))
