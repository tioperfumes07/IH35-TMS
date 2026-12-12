import re
OZ={'0.17':5,'0.25':7.5,'0.33':10,'0.34':10,'0.5':15,'0.68':20,'1':30,'1.0':30,'1.3':40,'1.4':40,'1.6':50,'1.7':50,'2':60,'2.0':60,'2.5':75,'2.7':80,'3':90,'3.0':90,'3.3':100,'3.4':100,'3.38':100,'3.6':110,'3.7':110,'4':120,'4.0':120,'4.2':125,'5':150,'5.0':150,'5.1':150,'6':180,'6.7':200,'6.8':200,'8':240,'8.4':250,'10':300}
VARIANT={'INTENSE','ELIXIR','NOIR','BLACK','ABSOLU','ABSOLUTE','PRIVE','ULTRA','EXTREME','SPORT','PARFUM','BLUE','RED','GOLD','SILVER','WHITE','PINK','ROSE','NIGHT','FRESH','CLASSIC','ORIGINAL','LIGHT','DARK','EXTRA','HOMME','FEMME','LEGEND','MIDNIGHT','OUD','PURE','SUMMER','EAU','LE','LA','PLATINUM','ICE','COLOGNE','ELIXIR','INFINITE','SECRET','LUXE','ROYAL','VIP','HEROES','PRIVATE','DEEP','WILD','FLOWER','BLOSSOM','MUSK','AQUA','ACQUA','PROFUMO','PROFONDO','REFILL','REFILLABLE','LIMITED','EDITION','COLLECTOR','DELUXE','NEW','2','3','4','5','9','212','1','NO','GIRL','BOY','KIDS','SUN','OCEAN','BOMB','VELVET','TWILIGHT','SHINE','DREAM','DREAMS','EUPHORIA','MAGNETIC','SOLAR','BOLD','SPARK','SHOCK','NIGHTS'}
STOP={'EDT','EDP','EDC','SPR','SP','SPRAY','VAPO','VP','ML','OZ','MAN','MEN','WOMAN','WOMEN','W','M','L','U','UNISEX','FOR','DE','DI','EAU','TOILETTE','PARFUM','BY','THE','AND','TESTER','TST','UNBOXED','NB','NO','BOX','(M)','(W)','HOMBRE','MUJER','POUR','LADIES','LADY','GENTS','GENTLEMAN','S'}
def size(t):
  t=t.upper().replace(',', '.')
  m=re.search(r'(\d+(?:\.\d+)?)\s*ML',t)
  if m: return float(m.group(1))
  m=re.search(r'(\d+(?:\.\d+)?)\s*(?:OZ|FL)',t)
  if m:
    v=m.group(1); return OZ.get(v, round(float(v)*29.57))
  m=re.search(r'\b(\d\.\d{1,2})\b',t)
  if m and m.group(1) in OZ: return OZ[m.group(1)]
  return None
def tester(t): return bool(re.search(r'\bTESTER\b|\bTST\b|\(T\)|\([MWU]T\)|\bTEST\b|UNBOX',t.upper()))
def isset(t): return bool(re.search(r'\bSET\b|\d\s*PC|\bPCS\b|\bGIFT\b|\bKIT\b|\+',t.upper()))
def conc(t):
  t=t.upper()
  for k,p in [('EXTRAIT',r'EXTRAIT'),('PARFUM',r'\bPARFUM\b(?!\s*SP)|\bPRFM\b|LE PARFUM'),('EDP',r'\bEDP\d*\b|EAU DE PARFUM|\bED PARFUM'),('EDT',r'\bEDTI?\b|EAU DE TOILETTE|TOILETTE'),('EDC',r'\bEDC\b|COLOGNE|\bCOL\b')]:
    if re.search(p,t): return k
  return None
def gender(t):
  t=' '+t.upper()+' '
  w=bool(re.search(r'[\s(]W[\s)]|WOMAN|WOMEN|\bFEMME\b|\(L\)|\bLADIES\b|\bHER\b|MUJER|\bL\s*$',t))
  m=bool(re.search(r'[\s(]M[\s)]|\bMAN\b|\bMEN\b|\bHOMME\b|\bHIM\b|HOMBRE',t))
  return 'W' if w and not m else 'M' if m and not w else None
ALIAS=[(r'\bABS\b\.?','ABSOLUTE'),(r'\bABSO\b\.?','ABSOLUTE'),(r'TOY2','TOY 2'),(r'GOODGIRL','GOOD GIRL'),(r'\bONE MILLION\b','1 MILLION'),(r'\bL\.12\.12\b','LACOSTE'),(r'\bMAGN\.','MAGNETIC '),(r'\bREF\b|REFILL\w*','REFILL')]
def words(t,brand=''):
  t=t.upper()
  for p,q in ALIAS: t=re.sub(p,q,t)
  t=re.sub(r'\d+(?:\.\d+)?\s*(?:ML|OZ|FL|L\b|G\b)','',t)
  t=re.sub(r'\d+\.\d+','',t)
  t=re.sub(r'\bV?\d{2,3}ML','',t)
  t=re.sub(r'\b(?:RE|COLL|LTD|LT)\s*\d{2}\b|\bRE\d{2}\b',' ',t)
  t=re.sub(r'[^A-Z0-9 ]',' ',t)
  b=set(re.findall(r'[A-Z0-9]+',(brand or '').upper()))
  return {x for x in t.split() if x not in STOP and x not in b and not re.match(r'^\d+(ML|OZ)?$',x) or x in ('212','1','2','3','4','5','9')} - b
def check(a,b,brand=''):
  """a = my line, b = other line. returns (verdict, reasons)"""
  r=[]
  sa,sb=size(a),size(b)
  if sa and sb and abs(sa-sb)/max(sa,sb)>0.12 and not (isset(a) or isset(b)): r.append(f'size {sa:g} vs {sb:g}')
  if tester(a)!=tester(b): r.append('tester vs regular')
  if isset(a)!=isset(b): r.append('set vs single')
  ca,cb=conc(a),conc(b)
  if ca and cb and ca!=cb: r.append(f'{ca} vs {cb}')
  ga,gb=gender(a),gender(b)
  if ga and gb and ga!=gb: r.append(f'gender {ga} vs {gb}')
  wa,wb=words(a,brand),words(b,brand)
  va,vb=wa&VARIANT,wb&VARIANT
  extra=(va^vb)-{'EAU','LE','LA','NEW','COLOGNE','PARFUM','HOMME','FEMME','NO','LIMITED','EDITION','ORIGINAL','CLASSIC'}
  if extra: r.append('variant '+'/'.join(sorted(extra)))
  core_a,core_b=wa-VARIANT,wb-VARIANT
  if core_a and core_b and not (core_a&core_b): r.append('name words differ')
  return ('OK' if not r else 'WRONG'), '; '.join(r)
