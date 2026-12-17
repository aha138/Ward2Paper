import assert from 'node:assert/strict'
import test from 'node:test'
import { Script } from 'node:vm'
import { buildSources, research } from '../src/sources.js'
import { readFulltext, paragraphs, selectPassages } from '../src/fulltext.js'
import { makeCard, html, markdown, assembleEvidence } from '../src/card.js'
import { example, demoCard } from '../src/example.js'
import { parsePubmed } from '../src/pubmed.js'

const row = 'The primary outcome occurred in 12.5% of participants at 30 days.'
const rec = 'For adults included in this trial, we recommend discussing option B.'
function med(id,type) {
  return '<PubmedArticle><MedlineCitation><PMID>'+id+'</PMID><Article><ArticleTitle>Evidence '+id+'</ArticleTitle>'+
    '<Abstract><AbstractText Label="ABSTRACT">The study compared two options and reported 40 events.</AbstractText></Abstract>'+
    '<PublicationTypeList><PublicationType>'+type+'</PublicationType></PublicationTypeList></Article></MedlineCitation>'+
    '<PubmedData><ArticleIdList><ArticleId IdType="doi">10.1010/ref'+id+'</ArticleId><ArticleId IdType="pmc">PMC'+id+'</ArticleId></ArticleIdList>'+
    '<ReferenceList><Reference><ArticleIdList><ArticleId IdType="doi">10.1010/wrong</ArticleId><ArticleId IdType="pmc">PMC999</ArticleId></ArticleIdList></Reference></ReferenceList></PubmedData></PubmedArticle>'
}
function article(id) {
  return '<pmc-articleset><article><front><article-meta><article-id pub-id-type="pmid">'+id+
    '</article-id><article-id pub-id-type="pmcid">PMC'+id+'</article-id><article-id pub-id-type="doi">10.1010/ref'+id+
    '</article-id></article-meta></front><body><sec id="S1"><title>Results</title><p>The <italic>primary</italic> outcome occurred in 12.5% of participants at 30 days.<xref ref-type="bibr">99</xref></p>'+
    '<sec id="S2"><title>Recommendations</title><table-wrap><table><tbody><tr><td>1</td><td>A</td><td>'+rec+
    '</td></tr></tbody></table></table-wrap></sec></sec></body><back><ref-list><p>A reference is not a finding and should not be read.</p></ref-list></back></article></pmc-articleset>'
}
const mock = {
  async get(path,p) {
    if(path==='esearch'){
      const id=p.db==='pmc'?'101':p.term.includes('guideline[pt]')?'102':'101'
      return JSON.stringify({esearchresult:{idlist:[id],count:1}})
    }
    if(path==='esummary') return JSON.stringify({result:{101:{articleids:[{idtype:'pmid',value:'101'}]}}})
    if(p.db==='pmc') return article(p.id)
    return '<PubmedArticleSet>'+p.id.split(',').map(id=>med(id,id==='102'?'Practice Guideline':'Randomized Controlled Trial')).join('')+'</PubmedArticleSet>'
  },
  async fetchJson(key){
    if(key==='crossref') return {message:{'total-results':2,items:[
      {title:['Previously found'],DOI:'10.1010/REF101'}, {title:['Supplement'],DOI:'10.1010/new'}]}}
    if(key==='registry')return {totalCount:1,studies:[{protocolSection:{
      identificationModule:{nctId:'NCT00000001',briefTitle:'Comparative study'},statusModule:{overallStatus:'COMPLETED'},
      designModule:{designInfo:{allocation:'RANDOMIZED'}}},hasResults:false}]}
    return {hitCount:1,resultList:{result:[{source:'MED',id:'101'}]}}
  }
}
test('true article PMCID and DOI are not overwritten by bibliography identifiers',()=>{
  const paper=parsePubmed(med('101','Practice Guideline'))[0]
  assert.equal(paper.pmcid,'PMC101')
  assert.equal(paper.doi,'10.1010/ref101')
  assert.equal(paper.kind,'guideline')
})
test('body excludes references and keeps section links and graded table rows',()=>{
  const rows=paragraphs(article(101),{pmid:'101',pmcid:'PMC101'})
  assert.equal(rows.length,2)
  assert.equal(rows[0].text,row)
  assert.equal(rows[1].text,'1 A '+rec)
  assert.match(rows[1].url,/PMC101\/#S2$/)
  assert.equal(selectPassages(rows,{kind:'guideline'},{},'discussing')[0].table,true)
  assert.equal(selectPassages(rows,{kind:'trial'},{},'absent').length,0)
})
test('an identity mismatch never attaches another article’s body',()=>{
  assert.throws(()=>paragraphs(article(101),{pmid:'102',pmcid:'PMC101'}),/标识/)
  assert.throws(()=>paragraphs(article(101),{pmid:'101',pmcid:'PMC101',doi:'10.1010/other'}),/标识/)
})
test('closed body yields a status without fabricated excerpts', async()=>{
  const p=await readFulltext({pmid:'101'}, {},null,null,()=>assert.fail())
  assert.deepEqual(p.sections,[])
  const closed=await readFulltext({pmcid:'PMC101'}, {},null,null,async()=>'<article/>')
  assert.equal(closed.sections.length,0)
})
test('multi-source preview stays offline and includes only English in the queries', async()=>{
  const result=await research({...example,mode:'preview'},null,{get:assert.fail,fetchJson:assert.fail})
  assert.equal(result.queries.length,5)
  for(const q of result.queries) assert.doesNotMatch(q.term,/[\u4e00-\u9fa5]/)
  assert.throws(()=>buildSources({...example,guidelineTopic:'病历号1234|sepsis'}),/身份/)
})
test('guideline-only search needs a topic and respects the formal publication type',async()=>{
  const r=await research({question:'指南如何描述适用人群？',p:'房颤|atrial fibrillation',study:'guideline'},null,mock)
  assert.deepEqual(r.papers.map(p=>p.kind),['guideline'])
  assert.match(r.history[0].term,/practice guideline\[pt\]/)
})
test('multiple hits deduplicate by PMID and DOI; registrations stay separate',async()=>{
  const r=await research(example,null,mock)
  assert.deepEqual(r.papers.map(p=>p.pmid),['101','102'])
  assert.deepEqual(r.papers[0].sources,['PubMed','PMC','Crossref'])
  assert.equal(r.leads.crossref.length,1)
  assert.equal(r.leads.registry[0].id,'NCT00000001')
  assert.equal(r.papers[0].sections.filter(s=>s.source).length,2)
  assert.equal(r.papers[1].sections.filter(s=>s.source).length,2)
})
test('one failed provider leaves other evidence intact',async()=>{
  const r=await research(example,null,{...mock,fetchJson:async k=>{
    if(k==='crossref')throw Error('HTTP 503')
    return mock.fetchJson(k)
  }})
  assert.match(r.issues[0],/Crossref.*503/)
  assert.equal(r.papers[0].pmid,'101')
  assert.equal(r.leads.registry.length,1)
})
test('Europe PMC can find candidates via its MED search and retrieve the matching PMID',async()=>{
  const r=await research({...example,source:'europepmc'},null,mock)
  assert.deepEqual(r.papers[0].sources,['Europe PMC'])
  assert.match(r.history[0].link,/europepmc.org/)
})
test('full text is matched to its segment and the card distinguishes guidelines from trials',async()=>{
  const r=await research(example,null,mock)
  const input={searchId:'k',findings:[
    {pmid:'101',claim:'干预组发生率为 12.5%。',quote:row,evidence:'fulltext'},
    {pmid:'102',claim:'指南建议与研究中的成年参与者讨论方案 B。',quote:rec,evidence:'fulltext'}
  ],followup:'如何评价研究结局？'}
  const combined=assembleEvidence(new Map([['k',r]]),input)
  const card=makeCard(combined,input)
  const md=markdown(card)
  assert.match(md,/随机试验 · 正文/)
  assert.match(md,/指南 · 正文/)
  assert.match(md,/PMC102\/#S2/)
  assert.match(md,/ClinicalTrials.gov/)
  assert.doesNotMatch(md,/不能|不意味着|解读边界|仅供科研学习|等效/)
  new Script(html(card).split('<script>')[1].split('</script>')[0])
  input.findings[0].evidence='abstract'
  assert.throws(()=>makeCard(combined,input),/未命中/)
  input.findings[0].evidence='fulltext'
  input.findings[0].claim='正文共报告 40 例。'
  assert.throws(()=>makeCard(combined,input),/数字/)
})
test('the sample uses concise source labels instead of boilerplate',()=>{
  assert.doesNotMatch(html(demoCard()),/不能|不意味着|解读边界|等效|仅供科研学习|解读待复核/)
})
test('an extra closing bracket produces a usable exact fragment, never a silent change', async()=>{
  const r=await research(example,null,mock)
  const item={pmid:'101',claim:'发生率 12.5%。',quote:row.slice(0,-1)+')',evidence:'fulltext'}
  const render=()=>makeCard(r,{findings:[item],followup:'如何观察长期结果？'})
  assert.throws(render,e=>{
    assert.match(e.message,/第 1 条 PMID 101 未命中/)
    const hint=JSON.parse(e.message.split('以下连续片段 ')[1])
    assert.ok(row.includes(hint) && hint.includes('12.5%'))
    item.quote=hint
    return true
  })
  assert.equal(render().findings[0].quote,item.quote)
  item.evidence='abstract'
  assert.throws(render,e=>!e.message.includes('以下连续片段') && e.message.includes('未命中'))
})
