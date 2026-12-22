"""Make a factual, credential-free snapshot of Railway's public catalog. Python 3 stdlib.
Run in a new directory: python3 /path/to/railway-top100-snapshot.py .
Only the two resulting JSON files are needed by the application. No template configurations or descriptions are retained.
"""
from datetime import datetime,timezone
from pathlib import Path
import collections,hashlib,json,re,sys,urllib.request
url="https://railway.com/deploy"
flags={
 "postgres":"Existing PostgreSQL database", "mysql":"Existing MySQL database", "mongo":"Existing MongoDB database",
 "redis":"Existing Redis endpoint","bitnami-redis":"Existing Redis endpoint","postgres-ha":"Existing PostgreSQL database",
 "pgvector-3":"Existing PostgreSQL database with pgvector", "SMKOEA":"Existing S3-compatible MinIO object store",
 "supabase":"Existing Supabase project", "XfUmjI":"Existing PocketBase backend", "T9CQ5w":"Existing Ollama model-serving API",
 "2fy758":"Existing Directus data API","directus-official":"Existing Directus data API","strapi":"Existing Strapi content API","e10OW1":"Existing Strapi content API",
 "opu-NU":"Existing NocoDB data API","jbG8JG":"Existing Baserow data API","wada5e":"Existing Teable data API",
 "umami-analytics":"Existing Umami analytics endpoint","mzYEXO":"Existing Plausible analytics endpoint",
 "_o12zG":"Existing RabbitMQ broker"
}
stamp=datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00","Z")
with urllib.request.urlopen(url,timeout=35) as res:
 if res.geturl()!=url:raise RuntimeError("Unexpected catalog origin")
 raw=res.read(16000001)
 if len(raw)>16000000:raise RuntimeError("Unexpected catalog size")
 httpdate=res.headers.get("Date")
t=raw.decode()
tok=r'"(?:[^"\\]|\\.)*"'
parts=re.split(r'\{name:('+tok+r'),description:',t)
record=re.compile(r',category:('+tok+r'|null),tags:.*?,id:('+tok+r'),createdAt:.*?,code:('+tok+r'),isApproved:.*?,projects:(\d+),recentProjects:',re.S)
bycode={};idcode={};dups=0
for nm,chunk in zip(parts[1::2],parts[2::2]):
 m=record.search(chunk)
 if not m:raise RuntimeError("Marketplace metadata format changed; recheck manually")
 c,i,k,n=m.groups()
 def dec(x):return json.loads(x,strict=False)
 name,cat,tid,code,ct=dec(nm),dec(c),dec(i),dec(k),int(n)
 # If a new opaque URL format appears, review the identity rules; never guess an application URL.
 if not re.fullmatch(r'[a-zA-Z0-9_-]+',code):raise RuntimeError("Unexpected public template code")
 if not cat:cat="Uncategorized"
 public=(name,cat,ct)
 if code in bycode:
  if bycode[code]!=public or idcode[code]!=tid:
   raise RuntimeError("Conflicting same-page duplicate; retry rather than guess")
  dups+=1
 bycode[code]=public;idcode[code]=tid
rawcount=(len(parts)-1)//2
assert rawcount==t.count(',projects:') and rawcount==dups+len(bycode) and len(bycode)>1000
ordered=sorted(bycode,key=lambda k:(-bycode[k][2],k))
out=[];proof=[]
for ix,k in enumerate(ordered[:100],1):
 n,c,p=bycode[k];assert all(ord(ch)>=32 and ord(ch)!=127 for ch in n+c)
 row=dict(rank=ix,name=n,sourceUrl=url+"/"+k,category=c,externalConnection=k in flags)
 if k in flags:row["notes"]=flags[k]+". Candidate only; availability needs separate verification."
 out.append(row);proof.append(dict(rank=ix,code=k,projects=p))
end=ordered[100]
date=stamp[:10]
meth=dict(snapshotDate=date,snapshotAtUtc=stamp,sourceUrl=url,rankingBasis="verified-usage",
 rankingMethod="Sorted every unique template in Railway’s public marketplace snapshot by its published projects counter, highest first. Ties use the case-sensitive template code in ascending ordinal order. This is a derived usage ranking, not Railway’s Popular tab or an endorsement.",
 counter="projects",counterMeaning="The exact counter Railway associates with each public template. It is not a count of unique customers, active production applications, successful runs or deployments made by Zenith.",
 rawRecordCount=rawcount,uniquePublicTemplates=len(bycode),duplicateOccurrences=dups,rankedCount=len(out),
 externalConnectionDefinition="Zenith editorial classification, independent of rank: the template’s primary named resource is a database, cache, object store, model-serving API, hosted data/content backend, analytics ingestion endpoint or queue that can be configured as a separate existing service. A stack merely containing a database or an app merely offering webhooks is not flagged. Flags are not verified integrations or permission to connect.",
 externalCandidateCount=sum(r["externalConnection"] for r in out),
 networkAction="One unauthenticated GET of the public marketplace page for the snapshot. No sign-in, secrets, launch, linking, provider mutation or template configuration retrieval.",
 technicalMethod="Read the public discovery object list embedded in the rendered HTML. Extract only name, category, code and integer projects per record. Use the native id for in-memory duplicate consistency checks; de-duplicate by case-sensitive canonical https://railway.com/deploy/{code}. Distinct templates with the same display name remain separate. Do not execute page scripts.",
 marketPageDocumentSha256=hashlib.sha256(raw).hexdigest(),httpDate=httpdate,
 firstOutsideCutoff=dict(rank=101,name=bycode[end][0],sourceUrl=url+"/"+end,projects=bycode[end][2]), usageEvidence=proof,
 sourceContext=["https://docs.railway.com/templates", "https://railway.com/changelog/2023-03-03-template-marketplace"])
def render(data):return (json.dumps(data,ensure_ascii=False,indent=2,allow_nan=False)+"\n").encode()
data=render(out);meth["datasetSha256"]=hashlib.sha256(data).hexdigest()
dest=Path(sys.argv[1] if len(sys.argv)>1 else ".")
for filename,contents in [("railway-top100.json",data),("railway-top100-method.json",render(meth))]:
 tmp=dest/(filename+".tmp");tmp.write_bytes(contents);tmp.replace(dest/filename)
print(json.dumps({k:v for k,v in meth.items() if k in {"snapshotAtUtc","rawRecordCount","uniquePublicTemplates","duplicateOccurrences","externalCandidateCount","datasetSha256","firstOutsideCutoff"}}))
