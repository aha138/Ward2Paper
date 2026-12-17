import {plan, search, parsePubmed, request} from './pubmed.js'
import {readFulltext, addPassages, pmcLink} from './fulltext.js'

const endpoints = {
  europepmc:'https://www.ebi.ac.uk/europepmc/webservices/rest/search',
  crossref:'https://api.crossref.org/works',
  registry:'https://clinicaltrials.gov/api/v2/studies'
}
const names = {pubmed:'PubMed',pmc:'PMC',europepmc:'Europe PMC',crossref:'Crossref',registry:'ClinicalTrials.gov',guidelines:'PubMed 指南'}
const types = {trial:'Randomized Controlled Trial',review:'Systematic Review',guideline:'Practice Guideline'}
const quote = t => '"'+t+'"'
const pmidsOnly = v=>/^\d{1,10}$/.test(v)
const link = (base,params)=>base+'?'+new URLSearchParams(params)
const keys = (pico,key)=>pico[key]?.terms || []
const primary = (pico,key)=>keys(pico,key)[0]
const namesFor = study=> study==='guideline' ? ['pubmed','pmc','crossref'] :
  study==='trial' ? ['pubmed','pmc','crossref','registry'] : ['pubmed','pmc','crossref']
const clean = s=>String(s || '').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,300)

export function buildSources(input) {
  const q=plan(input)
  const {study,pico}=q
  const source=input.source ?? 'multi'
  const mode=input.mode ?? 'auto', limit=input.limit ?? 5
  if(!['multi','pubmed','pmc','europepmc','crossref','registry'].includes(source)) throw Error('未知检索来源')
  if(!['auto','broad','focused','preview'].includes(mode)) throw Error('检索模式无效')
  if(!Number.isInteger(limit) || limit<1 || limit>8) throw Error('文献数量范围为 1–8')
  if(source==='registry' && study==='guideline') throw Error('请用指南检索或多库检索查找指南')
  const use=source==='multi'?namesFor(study):[source]
  if (study!=='guideline' && (input.guidelines ?? source==='multi')) use.push('guidelines')
  const args = mode==='broad'?['p','i']:['p','i','c']
  const pmcTerms=args.filter(k=>pico[k]).map(k=>'('+keys(pico,k).map(t=>quote(t)+(k==='p'?'[tiab]':'[arti]')).join(' OR ')+')')
  if (study==='trial') pmcTerms.push('(randomized[tiab] OR randomised[tiab])')
  if (study==='guideline') pmcTerms.push('(guideline[ti] OR guidelines[ti])')
  if (study==='review') pmcTerms.push('("systematic review"[tiab] OR "meta-analysis"[tiab])')
  const euroTerms=args.filter(k=>pico[k]).map(k=>'('+keys(pico,k).map(t=>'TITLE_ABS:'+quote(t)).join(' OR ')+')')
  if (types[study]) euroTerms.push('PUB_TYPE:'+quote(types[study]))
  euroTerms.push('SRC:MED')
  const titleTerms=args.map(k=>primary(pico,k)).filter(Boolean)
  if(study==='guideline') titleTerms.push('guideline')
  if(study==='review') titleTerms.push('systematic review')
  const registry={'query.cond':quote(primary(pico,'p')),
    'query.intr':['i',...(mode==='broad'?[]:['c'])].map(k=>primary(pico,k)).filter(Boolean).map(quote).join(' AND '),
    'filter.advanced':'AREA[DesignAllocation]RANDOMIZED'}
  // A broad disease guideline often doesn't name a particular drug in its abstract.
  const guide={question:input.question,study:'guideline',p:input.guidelineTopic||input.p,limit:3,mode}
  const guidePlan=use.includes('guidelines') ? plan(guide) : undefined
  const terms={pubmed:mode==='broad'?q.broad:q.focused,pmc:pmcTerms.join(' AND '),europepmc:euroTerms.join(' AND '),
    crossref:titleTerms.join(' '),registry:Object.values(registry).join(' AND '),
    guidelines:mode==='broad'?guidePlan?.broad:guidePlan?.focused}
  return {q,use,guide,registry,terms,limit,mode,source}
}

async function external(key, params, signal) {
  const url=link(endpoints[key],params)
  const timeout=AbortSignal.timeout(key==='crossref'?20000:12000)
  const r=await fetch(url,{redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout,
    headers:{accept:'application/json','user-agent':'Ward2Paper/1.1 (https://github.com/aha138/Ward2Paper)'}})
  if(!r.ok) throw Error('HTTP '+r.status)
  return await r.json()
}

function discovery(source,term,count,href,extra={}) {
  return {source:names[source],scope:'lookup',term,count,link:href,ids:[],warnings:[],...extra}
}

async function discover(key, opt, signal, get, fetchJson) {
  const {terms,registry,limit,source}=opt
  const term=terms[key]
  const size=source==='multi'?Math.min(4,limit):limit
  if (key==='pmc') {
    const r=JSON.parse(await get('esearch',{db:'pmc',term,retmode:'json',retmax:String(size+3),sort:'relevance'},signal)).esearchresult
    if (!Array.isArray(r?.idlist) || !/^\d+$/.test(r.count)) throw Error('响应格式异常')
    const ids=r.idlist.filter(pmidsOnly)
    const summary=ids.length?JSON.parse(await get('esummary',{db:'pmc',id:ids.join(','),retmode:'json'},signal)).result:{}
    const selected=ids.map(id=>summary[id]?.articleids?.find(x=>x.idtype==='pmid')?.value).filter(pmidsOnly)
    return {history:[discovery(key,term,Number(r.count),link('https://pmc.ncbi.nlm.nih.gov/search/',{term}),{
      ids:selected,warnings:[r.warninglist,r.errorlist].filter(Boolean).flatMap(x=>Object.values(x).flat()).map(String)
    })]}
  }
  if (key==='europepmc') {
    const r=await fetchJson(key,{query:term,format:'json',pageSize:String(size),resultType:'lite'},signal)
    const ids=r.resultList.result.filter(x=>x.source==='MED').map(x=>x.pmid || x.id).filter(pmidsOnly)
    return {history:[discovery(key,term,r.hitCount,link('https://europepmc.org/search',{query:term}),{ids})]}
  }
  if (key==='crossref') {
    const params={'query.title':term,rows:String(size),filter:'type:journal-article',select:'DOI,title,issued'}
    const {message}=await fetchJson(key,params,signal)
    const records=message.items.filter(x=>x.title?.[0] && /^10\.\d{4,9}\/\S+$/i.test(x.DOI)).map(x=>({
      title:clean(x.title[0]),doi:x.DOI,year:x.issued?.['date-parts']?.[0]?.[0] || null,
      url:'https://doi.org/'+encodeURI(x.DOI).replaceAll('#','%23')
    }))
    return {history:[discovery(key,term,message['total-results'],link(endpoints[key],params))],records}
  }
  const params={...registry,countTotal:'true',pageSize:String(size),
    fields:'NCTId,BriefTitle,DesignAllocation,OverallStatus,PrimaryOutcomeMeasure,EnrollmentCount,CompletionDate,HasResults'}
  const r=await fetchJson(key,params,signal)
  const trials=r.studies.map(x=>{
    const p=x.protocolSection, id=p.identificationModule.nctId
    if(!/^NCT\d{8}$/.test(id) || p.designModule?.designInfo?.allocation!=='RANDOMIZED') return null
    return {id,title:clean(p.identificationModule.briefTitle),status:p.statusModule?.overallStatus ?? null,
      outcome:clean(p.outcomesModule?.primaryOutcomes?.[0]?.measure),hasResults:x.hasResults===true,
      url:'https://clinicaltrials.gov/study/'+id}
  }).filter(Boolean)
  return {history:[discovery(key,term,r.totalCount,link(endpoints[key],params))],trials}
}

function accepts(p,study) {
  if(study==='all') return true
  if(study==='review') return p.types.some(t=>/^(systematic review|meta-analysis)$/i.test(t))
  return p.kind===study
}

export async function research(input,signal,io={}) {
  const opt=buildSources(input), {q,use,guide,terms,mode,limit,source}=opt
  const preview=use.map(k=>({source:names[k],term:terms[k]}))
  if (mode==='preview') return {...q,preview:true,queries:preview,message:'检索式预览 · 未联网'}
  const get=io.get||request
  const results=await Promise.allSettled(use.map(async key=>{
    if(key==='pubmed' || key==='guidelines'){
      const g=key==='guidelines'
      const result=await search(g?guide:input,signal,get)
      for(const h of result.history) h.source=g||q.study==='guideline'?names.guidelines:names.pubmed
      return result
    }
    return discover(key,opt,signal,get,io.fetchJson||external)
  }))
  signal?.throwIfAborted()
  const history=[], issues=[], records=[], trials=[], found=new Map()
  function remember(p) {
    if(!found.has(p.pmid)) found.set(p.pmid,p)
  }
  results.forEach((r,i)=>{
    const key=use[i]
    if(r.status==='rejected'){
      const detail=String(r.reason?.message || '')
      const issue=names[key]+' 暂未返回'+(detail.match(/HTTP \d{3}/)?.[0]?' · '+detail.match(/HTTP \d{3}/)[0]:'')
      issues.push(issue)
      return
    }
    const {history:trail,papers=[],records:links=[],trials:registry=[]}=r.value
    history.push(...trail)
    papers.forEach(remember)
    records.push(...links)
    trials.push(...registry)
  })
  const supplemental=[...new Set(history.filter(h=>h.scope==='lookup').flatMap(h=>h.ids))].filter(id=>!found.has(id))
  if (supplemental.length) {
    try {
      const xml=await get('efetch',{id:supplemental.join(','),retmode:'xml',rettype:'abstract'},signal)
      parsePubmed(xml).filter(p=>accepts(p,q.study)).forEach(remember)
    } catch {
      signal?.throwIfAborted()
      issues.push('补充条目暂未取得 PubMed 记录')
    }
  }
  const all=[...found.values()]
  const main=all.filter(p=>p.kind!=='guideline')
  const guides=all.filter(p=>p.kind==='guideline')
  const papers=q.study==='guideline'?guides.slice(0,limit):[
    ...main.slice(0,limit),...guides.slice(0,use.includes('guidelines')?3:Math.max(0,limit-main.length))]
  // Reserve one slot for a PMC-only candidate outside the PubMed first page.
  if (source==='multi' && q.study!=='guideline') {
    const extra=main.find(p=>p.pmcid && !papers.includes(p) &&
      history.some(h=>h.source==='PMC' && h.ids.includes(p.pmid)))
    if(extra) papers.push(extra)
  }
  const doiSet=new Set()
  for(const p of papers) {
    p.sources=[...new Set(history.filter(h=>h.ids.includes(p.pmid)).map(h=>h.source))]
    if (p.doi && records.some(x=>x.doi.toLowerCase()===p.doi.toLowerCase())) p.sources.push('Crossref')
    if (p.doi) doiSet.add(p.doi.toLowerCase())
    if (p.pmcid) p.fullTextUrl=pmcLink(p.pmcid)
  }
  const reading=input.fullText ?? true
  if (reading) {
    const prioritized=[...papers.filter(p=>p.kind==='trial' && p.pmcid).slice(0,2),
      ...papers.filter(p=>p.kind==='guideline' && p.pmcid).slice(0,1)]
    await Promise.all(prioritized.map(async p=>{
      try {addPassages(p,await readFulltext(p,q.pico,null,signal,get))}
      catch {signal?.throwIfAborted(); p.fullTextStatus='正文暂未取得';issues.push('PMID '+p.pmid+' 正文暂未取得')}
    }))
  }
  const catalog=records.filter(x=>{
    const key=x.doi.toLowerCase()
    if(doiSet.has(key))return false
    doiSet.add(key)
    return true
  })
  return {...q,date:new Date().toISOString().slice(0,10),history,papers,issues,
    leads:{crossref:catalog,registry:trials},
    message:'sections 中 source=fulltext 为正文，其余为摘要。leads 为补充题录和注册信息。按原始研究和指南分开汇报。'}
}
