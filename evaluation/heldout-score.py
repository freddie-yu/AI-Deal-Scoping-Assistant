"""Frozen expected line/type coverage, citation exactness, independent clarification topic score.
Gold data never enters the provider messages. Semantic claims require manual review."""
import json, pathlib, re
root=pathlib.Path(__file__).parent
cases={c['id']:c for c in json.loads((root/'heldout-cases.json').read_text())}
ev=root/'heldout-live'
runs=json.loads((ev/'app-results.json').read_text())['cases']
out=[]
for a in runs:
 c=cases[a['fixture']]
 raw=json.loads((ev/(a['id']+'.json')).read_text())
 row={'fixture':a['fixture'],'accepted':a['accepted'],'noMutation':a.get('noMutation'),'durationMs':raw.get('durationMs'),'attempts':raw.get('attempts',[]),'exportHashVerified':a.get('exportHashVerified'),'unreviewedApprovalBlocked':a.get('unreviewedApprovalBlocked'),'gate':a.get('gateStatus'),'expectedRequirements':len(c['required']),'expectedQuestions':len(c['questionPatterns']),'failure':a.get('error')}
 try:d=json.loads(raw['response']['choices'][0]['message']['content'])
 except (KeyError,ValueError,TypeError):out.append(row);continue
 sections={f'SRC_{i:02d}':v for i,v in enumerate(c['lines'],1)}
 def exact(e):return e.get('documentId')=='DOC_01' and bool(e.get('excerpt')) and sections.get(e.get('sectionId'),'').count(e['excerpt'])==1
 req=d['requirements']
 anchors=[e for k in ['requirements','questions','assumptions','context'] for v in d.get(k,[]) for e in v.get('evidence',v.get('sources',[]))]
 direct=[v for v in req if v['origin']=='CUSTOMER_STATED']
 matched=sum(any(v['type']==t and any(exact(e) and e['sectionId']==f'SRC_{i:02d}' for e in v['evidence']) for v in req) for i,t in c['required'])
 q=[x['question'] for x in d['questions']]
 hits=[[i for i,p in enumerate(c['questionPatterns']) if re.search(p,s,re.I)] for s in q]
 independent=set(h[0] for h in hits if len(h)==1)
 forbidden=[v for v in c['forbidden'] if v.lower() in json.dumps(d,ensure_ascii=False).lower()]
 row.update(requirementCoverage=matched,actualRequirements=len(req),exactCitations=sum(map(exact,anchors)),citationTotal=len(anchors),directVerbatim=sum(any(e['relation']=='DIRECT' and ' '.join(e['excerpt'].split())==' '.join(v['description'].split()) for e in v['evidence']) for v in direct),directTotal=len(direct),independentQuestions=len(independent),questionCount=len(q),compound=[s for s,h in zip(q,hits) if len(h)>1],forbiddenMatches=forbidden,requirements=[(v['type'],v['description']) for v in req],questions=q,context=[(v['topic'],v['text']) for v in d['context']])
 out.append(row)
(ev/'score.json').write_text(json.dumps(out,ensure_ascii=False,indent=2))
for r in out:print(json.dumps(r,ensure_ascii=False))
