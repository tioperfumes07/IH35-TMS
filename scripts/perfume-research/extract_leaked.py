#!/usr/bin/env python3
"""THE extractor (ROUND 174.2 — the only one; ported from the Lead's ~/Downloads/_claude-work/extract.py).
Evidence files are PLAIN TEXT: line 1 "URL: ...", line 2 "FETCHED: ...", then the page text with HTML already stripped.
There is no <title> tag in them — searching for one gave 0 titles across 297 folders; the title is the FIRST CONTENT LINE.
Every page passes page_guard first (block / challenge / 404 / parked / coming-soon = not evidence; a host that is neither the
company's email domain nor named after it = foreign), and a proposed name read off an address is refused (research_law, L2).

  python3 scripts/perfume-research/extract_leaked.py --export <fresh engine export> [--quarantine] [--out <csv>]

Extract a company name and emails from the evidence pages (no person: L11)
already saved under applists/evidence/<company_id>/.

Honest rules:
  - every value carries the exact file it came from
  - nothing is invented; if no signal fires the row says UNKNOWN
  - a value is only 'ready' when two independent signals agree, or one strong
    signal (the site literally naming itself) fires
"""
import json, re, os, collections, csv, sys, shutil, datetime
# ROUND 174.2: one guard decides what a saved page is worth (block / challenge / 404 / parked / coming-soon / foreign host),
# shared with the fetchers so the same page can never be saved by one and trusted by the other.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import argparse
import page_guard as pg
from research_law import name_from_address

_ap=argparse.ArgumentParser()
_ap.add_argument('--export', required=True, help='a FRESH engine export')
_ap.add_argument('--applists', default=os.path.expanduser('~/Downloads/_claude-work/applists/'))
_ap.add_argument('--out', default=os.path.expanduser('~/Desktop/12-14-2026-LEAKED-EXTRACTED-READY.csv'))
_ap.add_argument('--quarantine', action='store_true', help='MOVE refused pages to evidence-quarantine-174-2/ (never delete)')
ARGS=_ap.parse_args()
AP=os.path.join(ARGS.applists,''); EV=AP+'evidence/'
exp=json.load(open(ARGS.export))
QUAR=AP+'evidence-quarantine-174-2/'   # bad evidence is MOVED here, never deleted (owner law: never delete data)
APPLY_QUARANTINE=ARGS.quarantine
comps={c['id']:c for c in exp['companies']}
pbyc=collections.defaultdict(list)
for p in exp['people']: pbyc[p['company_id']].append(p)
leak={L['id'] for L in json.load(open(AP+'leaked-status-final.json'))}

EMAIL=re.compile(r'[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}')
JUNK_MAIL=re.compile(r'@(sentry|wixpress|example|sentry\.io|godaddy|shopify|squarespace|'
    r'wordpress|schema\.org|w3\.org|googleapis|gstatic|cloudflare|jquery)', re.I)
ROLE_LOCAL=re.compile(r'^(info|sales|ventas|contact|contacto|admin|office|orders|pedidos|compras|'
    r'export|import|accounts?|accounting|billing|service|customer|support|hello|hola|shop|store|'
    r'team|marketing|atencion|clientes|mail|correo|general|cs|care)$', re.I)

OPERATED=re.compile(r'(?:operated by|owned by|a brand of|is a trading name of|trading as|'
    r'propiedad de|operado por)\s+([A-Z][\w&.\'\- ]{2,60}?)(?:\.|,|\n|$)')
COPYRIGHT=re.compile(r'(?:©|\(c\)|copyright)\s*(?:\d{4}\s*[-–]?\s*\d{0,4})?\s*'
    r'([A-Z][\w&.\'\- ]{2,60}?)(?:\.|,|\||All rights|Todos los|\n|$)', re.I)
RIGHTS=re.compile(r'([A-Z][\w&.\'\- ]{2,60}?)[\.,]?\s*(?:All rights reserved|Todos los derechos)', re.I)
SPLIT=re.compile(r'\s[–—|\-•]\s')

BLOCKED=re.compile(r'(attention required|just a moment|access denied|forbidden|'
    r'404 not found|page not found|not found|coming soon|under construction|'
    r'domain (is )?for sale|parked|this domain|enable javascript|checking your browser|'
    r'captcha|cloudflare|are you a robot|verify you are human|temporarily unavailable|'
    r'service unavailable|bad gateway|site can.?t be reached|error 5\d\d|error 4\d\d)', re.I)

# a saved page that belongs to someone else entirely
FOREIGN=re.compile(r'^(facebook|instagram|linkedin|twitter|x\.com|youtube|tiktok|pinterest|'
    r'microsoft|google|apple|amazon|wikipedia|yelp|bbb|dnb|zoominfo|rocketreach|signalhire|'
    r'crunchbase|bloomberg|opencorporates|voterdirectory|informer|allbiz|alibaba|indiamart|'
    r'wyzen|whois|godaddy|namecheap|sedo|hugedomains)', re.I)

TITLEY=re.compile(r'^(inc|llc|ltd|corp|co|sa|s\.a\.|gmbh|medios de pago|formas de pago|payment methods|security check|'
    r'shopping cart|my account|mi cuenta|welcome|bienvenidos?|home|inicio|contact|contacto|about|about us|nosotros|terms|privacy|'
    r'shop|store|products|productos|cart|checkout|login|log in|register|search|page not found|'
    r'404|error|menu|skip to content)$', re.I)

PERSON=re.compile(r'\b([A-Z][a-zÀ-ſ]{1,15}\s+[A-Z][a-zÀ-ſ]{2,20}(?:\s+[A-Z][a-zÀ-ſ]{2,20})?)\b')
PERSON_CUE=re.compile(r'(owner|founder|director|manager|gerente|propietari|dueñ|president|ceo|'
    r'sales|ventas|contact person|attn|atención)', re.I)

NOT_PERSON_WORD={'at','the','our','your','for','and','with','from','by','in','on','of','to','international','duty','free',
    'perfume','perfumes','fragrance','fragrances','beauty','cosmetics','shop','store','tienda','group','grupo','trading','company',
    'sales','ventas','contact','contacto','customer','service','servicio','manager','director','owner','founder','team','home',
    'about','privacy','terms','policy','new','york','san','los','las','del','de','la','el','mexico','texas','miami','city','street',
    'avenue','road','suite','office','email','phone','call','us','more','read','learn','click','here','shipping','returns','all','rights'}

def read_pages(cid):
    d=os.path.join(EV,cid); out=[]
    if not os.path.isdir(d): return out
    for fn in sorted(os.listdir(d)):
        fp=os.path.join(d,fn)
        if not os.path.isfile(fp): continue
        try: t=open(fp,encoding='utf-8',errors='ignore').read()
        except Exception: continue
        lines=t.split('\n')
        url=lines[0][5:].strip() if lines and lines[0].startswith('URL:') else ''
        if not url.lower().startswith('http'):
            continue                        # owner-mail / app-export lines are not web pages: not judged here, never foreign
        body='\n'.join(lines[3:]) if len(lines)>3 else ''
        why=pg.page_verdict(body)
        if why:                             # a block / challenge / 404 / parked / coming-soon page is NOT evidence of anything
            out.append((fn,url,why,True)); continue
        out.append((fn,url,body,False))
    return out

def host_of(url):
    m=re.match(r'https?://([^/]+)', url or '')
    return (m.group(1).lower().replace('www.','') if m else '')

def brand_from_host(h):
    if not h: return ''
    core=h.split('.')[0]
    return re.sub(r'[-_]+',' ',core).title()

def extract(cid):
    pages=read_pages(cid)
    if not pages: return None
    names=collections.Counter(); name_src={}
    emails={}
    host=''
    bad=[(p[0],p[1],p[2]) for p in pages if p[3]]
    blocked=len(bad)
    pages=[p for p in pages if not p[3]]
    if not pages: return dict(cid=cid, blocked=blocked, dead=True, bad=bad)
    # the evidence must belong to THIS company: its host has to match one of its
    # own email domains, or the company name, otherwise it is someone else's site
    own=set()
    for pr in pbyc.get(cid,[]):
        for e in ([pr.get('email')]+(pr.get('other_emails') or [])):
            if e and '@' in e: own.add(e.rsplit('@',1)[1].lower())
    cname=comps.get(cid,{}).get('name') or ''
    own_emails={e.lower() for pr in pbyc.get(cid,[]) for e in [pr.get('email')]+(pr.get('other_emails') or []) if e and '@' in e}
    keep=[]
    for fn,url,body,_ in pages:
        why=pg.host_belongs(url, own, cname)    # the FOREIGN host check now runs first, before any name match can pass it
        if why: bad.append((fn,url,why))
        else: keep.append((fn,url,body))
    foreign = len(pages)-len(keep)
    pages=keep
    if not pages: return dict(cid=cid, blocked=blocked, foreign=foreign, dead=True, bad=bad)
    for fn,url,body in pages:
        host = host or host_of(url)
        first=''
        for ln in body.split('\n'):
            ln=ln.strip()
            if ln: first=ln; break
        # 1. title line brand
        if first and not TITLEY.match(first):
            for part in SPLIT.split(first):
                part=part.strip(' .|-–—')
                if 2<len(part)<60 and not TITLEY.match(part) and re.fullmatch(r"[\w&.'’\- ]+",part) and not BLOCKED.search(part) and not FOREIGN.match(part) and re.search(r'[A-Za-z]',part):
                    if len(part.split())<=6:
                        names[part]+=2; name_src.setdefault(part,fn)
        # 2. explicit self-naming
        for rx,wt in ((OPERATED,6),(RIGHTS,4),(COPYRIGHT,3)):
            for m in rx.finditer(body):
                v=re.sub(r'\s+',' ',m.group(1)).strip(' .,|')
                if 2<len(v)<60 and len(v.split())<=6 and not TITLEY.match(v):
                    names[v]+=wt; name_src.setdefault(v,fn)
        # 3. emails
        for e in EMAIL.findall(body):
            e=e.lower().strip('.')
            if JUNK_MAIL.search('@'+e.split('@',1)[1]): continue
            emails.setdefault(e,fn)
        # 4. (person-name extraction STOPPED under L11, owner 12-15: 0 real names out of 216 — "Santa Cruz", "Order
        #    Confirmation", "Middle East", "Legal Notice", "Boolean Number String". Not ported. People come only from a
        #    signature or a mail display name, never from page text.)
    hb=brand_from_host(host)   # ROUND 174.2: NEVER a name candidate (owner law: never name a company after its domain);
                               # it only confirms a name the pages themselves print

    best_name, best_n = ('',0)
    if names: best_name,best_n = names.most_common(1)[0]
    # confidence: strong if the site named itself, or title agrees with the domain
    strong = best_n>=4 or (best_n>=2 and hb and hb.lower().replace(' ','') in best_name.lower().replace(' ',''))
    if best_name and ('@' in best_name or name_from_address(best_name, sorted(own_emails))): best_name,strong='',False

    biz=[e for e in emails if not ROLE_LOCAL.match(e.split('@')[0])]
    role=[e for e in emails if ROLE_LOCAL.match(e.split('@')[0])]
    return dict(cid=cid, host=host, bad=bad,
        name=best_name, name_score=best_n, name_src=name_src.get(best_name,''),
        name_ready=bool(best_name) and strong,
        emails_role=sorted(role)[:5], emails_person=sorted(biz)[:5],
        pages=len(pages))

targets=[]
for cid in leak:
    c=comps.get(cid)
    if not c: continue
    nm=(c.get('name') or '').strip()
    named=[p for p in pbyc.get(cid,[]) if (p.get('name') or '').strip() and '@' not in (p.get('name') or '')]
    need=[]
    if '@' in nm or not nm: need.append('company')
    if not named: need.append('person')
    if need: targets.append((cid,nm,need))

st=collections.Counter(); out=[]; lists=collections.defaultdict(list); moved=0
def quarantine(cid, bad):
    """MOVE (never delete) the refused pages to evidence-quarantine-174-2/<cid>/ and log each with its reason."""
    global moved
    for fn,url,why in bad:
        src=os.path.join(EV,cid,fn)
        if not os.path.isfile(src): continue
        os.makedirs(os.path.join(QUAR,cid),exist_ok=True)
        shutil.move(src, os.path.join(QUAR,cid,fn)); moved+=1
        with open(QUAR+'_moved.jsonl','a') as fh:
            fh.write(json.dumps({'company_id':cid,'file':fn,'url':url,'reason':why,
                                 'at':datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')})+'\n')
for cid,nm,need in targets:
    r=extract(cid)
    if not r:
        doms,_n=pg.company_identity(exp,cid); w=(comps.get(cid,{}).get('website') or '').strip()
        if w or any(not pg.FREE_MAIL.match(d) for d in doms):
            st['own site, no readable page (refused or unreachable, see evidence/_refused-174-2.jsonl)']+=1; lists['own_site_unread'].append(cid)
        else:
            st['no own website (free mail only): web research cannot apply, route to his mail']+=1; lists['no_own_site'].append(cid)
        continue
    if APPLY_QUARANTINE and r.get('bad'): quarantine(cid, r['bad'])
    if r.get('dead'):
        if r.get('foreign'): st['saved pages belong to a DIFFERENT company']+=1; lists['foreign'].append(cid)
        else: st['every saved page was a block/error/parked/coming-soon page']+=1; lists['blocked'].append(cid)
        continue
    ready=[]
    if 'company' in need and r['name_ready']: ready.append('company')
    if ready: st['READY TO WRITE']+=1; lists['ready'].append(cid)
    else: st['real pages, nothing extractable']+=1; lists['nothing'].append(cid)
    out.append([cid, nm, '+'.join(need), '+'.join(ready) or 'NOT READY',
                r['name'], r['name_score'], r['name_src'],
                '', '',
                '; '.join(r['emails_person']), '; '.join(r['emails_role']),
                r['host'], r['pages']])

print("leaked companies needing a name:", len(targets))
for k,v in st.most_common(): print("  ", k+":", v)

json.dump(dict(lists),open(AP+'174-2-buckets.json','w'),indent=1)
if APPLY_QUARANTINE: print("   refused pages moved to quarantine:", moved)
p=ARGS.out
with open(p,'w',newline='') as f:
    w=csv.writer(f)
    w.writerow(['company_id','current_name','needs','ready','proposed_company_name','name_score',
                'name_evidence_file','proposed_person','person_evidence_file',
                'personal_emails_on_page','role_emails_on_page','site_host','pages_with_content'])
    for r in sorted(out, key=lambda x:(x[3]=='NOT READY', -x[5])): w.writerow(r)
print("wrote", p)
print()
for r in [x for x in out if x[3]!='NOT READY'][:15]:
    print("  ", (r[1] or '')[:30].ljust(30), "->", (r[4] or '')[:30].ljust(30), "|", r[3])
