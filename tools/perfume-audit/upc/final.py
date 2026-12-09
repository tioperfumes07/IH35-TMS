import pickle,collections
res=pickle.load(open('res.pkl','rb')); F=pickle.load(open('mergeflag.pkl','rb'))
def verdict(r):
    s=r['status']; ns=r.get('name_score'); dis=r.get('dis') or []
    if s.startswith('NOT LINKED'): return '6 NOT LINKED (no item)'
    if s.startswith('LINKED —'): return '5 CANNOT IDENTIFY LINKED ITEM'
    if s.startswith('UPC CONFLICT'): return '4 WRONG/CHECK — vendor UPC differs from item UPC'
    if s.startswith('UPC CONFIRMED'):
        if ns is not None and ns<60: return '4 WRONG/CHECK — UPC sits on an item with a different name'
        if any(d.startswith(('size','tester','item is tester')) for d in dis): return '4 WRONG/CHECK — UPC match but size/tester differ'
        if dis: return '2 VERIFIED BY UPC — item attribute to correct'
        return '1 VERIFIED BY UPC'
    if s.startswith('ITEM HAS NO UPC'):
        if (ns is not None and ns<60) or dis: return '4 WRONG/CHECK — name/attributes differ'
        return '3 LINK OK BY DESCRIPTION — add vendor UPC to item'
    # name links
    if 'NAME DIFFERS' in s or dis: return '4 WRONG/CHECK — name/attributes differ'
    if s=='NAME LINK (no UPC on vendor line)': return '3 VERIFIED BY DESCRIPTION (name+size+type/gender)'
    return '3b PROBABLE — vendor line too short to prove'
for r in res:
    r['verdict']=verdict(r)
    if r.get('live_item') in F and r['verdict'].startswith(('1','2')): r['verdict']='4 WRONG/CHECK — item holds UPCs of different products'
    r['item_merge_flag']='; '.join(F[r['live_item']][0]) if r.get('live_item') in F else ''
pickle.dump(res,open('res_final.pkl','wb'))
C=collections.Counter(r['verdict'] for r in res)
for k in sorted(C): print(C[k],k)
print('total',len(res))
for v in ['La Esperanza Fragrances (Clasica / Versailles - Vikram)','Sonia','Broadway (wholesale competition)']:
    print(v[:20],sorted(collections.Counter(r['verdict'][:2] for r in res if r['vendor']==v).items()))
