import pdfplumber,re,sys,json
def parse(path):
    pdf=pdfplumber.open(path); out=[]; orphans=[]; sec=None
    for pi,p in enumerate(pdf.pages):
        W=p.extract_words(keep_blank_chars=True,x_tolerance=1.5)
        PR=sorted(w['x0'] for w in W if re.fullmatch(r'\s*\$\s*[\d,]+\.\d{2}\s*',w['text']))
        cl=[]
        for x in PR:
            if not cl or x-cl[-1][-1]>40: cl.append([x])
            else: cl[-1].append(x)
        cl=[c for c in cl if len(c)>=3] or [[p.width]]
        bounds=[];lo=0
        for c in cl: hi=max(c)+20; bounds.append((lo,hi)); lo=hi
        for col,(lo,hi) in enumerate(bounds):
            ws=[w for w in W if lo<=w['x0']<hi]
            descs=[w for w in ws if not re.fullmatch(r'\s*\$\s*[\d,]+\.\d{2}\s*',w['text'])]
            prices=[w for w in ws if re.fullmatch(r'\s*\$\s*[\d,]+\.\d{2}\s*',w['text'])]
            # inline prices inside desc text
            items=[]
            for d in sorted(descs,key=lambda w:w['top']):
                t=d['text'].strip()
                m=re.match(r'(.*?)\s*\$\s*([\d,]+\.\d{2})\s*$',t)
                if m: items.append([d['top'],m.group(1).strip(),float(m.group(2).replace(',','')),d['x0']]); continue
                items.append([d['top'],t,None,d['x0']])
            used=set()
            for pr in sorted(prices,key=lambda w:w['top']):
                v=float(pr['text'].strip().lstrip('$').strip().replace(',',''))
                best=None
                for i,it in enumerate(items):
                    if it[2] is None and i not in used and abs(it[0]-pr['top'])<=4:
                        if best is None or abs(it[0]-pr['top'])<abs(items[best][0]-pr['top']): best=i
                if best is None:
                    # wrapped description: price on the line below the text
                    for i,it in enumerate(items):
                        if it[2] is None and i not in used and 0< pr['top']-it[0]<=12: best=i
                if best is None: orphans.append((pi+1,col,pr['top'],v)); continue
                items[best][2]=v; used.add(best)
            for it in sorted(items):
                top,t,v,x=it
                if v is not None: out.append(dict(page=pi+1,col=col,top=top,description=t,price=v,section=sec,comp=None))
                else:
                    if re.fullmatch(r'\d{1,2}',t): continue
                    if re.search(r'\+|^\d|^\d*\.\d',t) and out and out[-1]['col']==col and out[-1]['page']==pi+1:
                        out[-1]['comp']=((out[-1]['comp']+' ') if out[-1]['comp'] else '')+t
                    elif re.search(r'PHONE|NOVEMBER|DECEMBER|LAREDO|JUAREZ|GRACIAS|PRECIOS|DUDA|PEDIMOS|DESCRIPCION|PRECIO|WHATSAPP|ESPERANZA',t.upper()): pass
                    else: sec=t
    return out,orphans
if __name__=='__main__':
    o,orph=parse(sys.argv[1]); print(len(o),round(sum(r['price'] for r in o),2),'orphans',len(orph),orph[:10])
    json.dump(o,open(sys.argv[2],'w'))
