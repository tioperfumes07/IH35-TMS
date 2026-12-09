import pickle,collections,re,sys
sys.argv=['x']
exec(open('verify.py').read().split('res=[]')[0])
dupu=collections.defaultdict(list)
for x in items:
    for u in x['_upcs']: dupu[u.zfill(14)].append(x)
D=[(u,xs) for u,xs in dupu.items() if len(xs)>1]
print('UPCs on more than one item',len(D),'items involved',sum(len(x) for _,x in D))
for u,xs in D[:10]: print(u,[ (x['Item'][:50],x['Lists linked']) for x in xs])
bad=[x for x in items if x['_bad']]; print('items with invalid UPC',len(bad)); 
for x in bad[:10]: print(x['Item'][:60],x['UPCs'],x['_bad'])
# HK barcodes in 008
import pickle as P
I8=P.load(open('../hk2/i8.pkl','rb'))
c=collections.Counter()
for d in I8:
    for b in d['barcodes']:
        c['valid' if fix(b) else 'invalid']+=1
print('HK 008 barcodes',c)
print([ (d['item'],d['barcodes']) for d in I8 if any(not fix(b) for b in d['barcodes'])][:15])
pickle.dump((D,bad),open('itemchk.pkl','wb'))
