import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../src/index.js'
import { example, demoCard, studies } from '../src/example.js'
import { plan, search, parsePubmed } from '../src/pubmed.js'
import { assembleEvidence, html, makeCard, markdown } from '../src/card.js'
import { Script } from 'node:vm'

const phrase = 'The event rate was 14.3% in group A and 15.4% in group B.'
const record = (id,type='Clinical Trial')=>'<PubmedArticle><MedlineCitation><PMID>'+id+'</PMID><Article>'+
  '<Journal><JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue><ISOAbbreviation>J Example</ISOAbbreviation></Journal>'+
  '<ArticleTitle>One <i>two</i> &amp; three</ArticleTitle><Abstract><AbstractText Label="RESULTS">'+phrase+'</AbstractText>'+
  '<AbstractText Label="CONCLUSIONS">Read carefully.</AbstractText></Abstract>'+
  '<PublicationTypeList><PublicationType>'+type+'</PublicationType></PublicationTypeList></Article></MedlineCitation>'+
  '<PubmedData><ArticleIdList><ArticleId IdType="doi">10.1010/test</ArticleId></ArticleIdList></PubmedData></PubmedArticle>'
const xml='<PubmedArticleSet>'+record('11')+record('12','Retracted Publication')+record('13')+'</PubmedArticleSet>'
const result = {...plan(example),papers:parsePubmed(xml),date:'2026-12-17',history:[]}
const finding = {pmid:'11',quote:phrase,claim:'发生率分别为 14.3% 和 15.4%。',limit:'仅为教学示例'}
const card = changes=>makeCard(result,{findings:[{...finding,...changes}],followup:'研究结局如何定义？'})
const ids = (...idlist)=>JSON.stringify({esearchresult:{count:String(idlist.length),idlist}})
const mock = async path=>path==='esearch'?ids('11'):xml

test('PICO separates focused and broad search',()=>{
  const p=plan(example)
  assert.match(p.focused,/saline/)
  assert.doesNotMatch(p.broad,/saline|kidney/)
  assert.match(p.broad,/randomized controlled trial/)
  assert.doesNotMatch(p.focused,/[\u3400-\u9fff]/)
  assert.match(p.focused,/NOT retracted publication/)
})
test('optional comparison and review filter',()=>{
  const p=plan({...example,c:undefined,study:'review'})
  assert.doesNotMatch(p.focused,/saline/)
  assert.match(p.focused,/meta-analysis/)
})
test('medical terms accept possessives and normalize typographic punctuation safely',()=>{
  const p=plan({...example,i:"平衡晶体液｜Ringer’s lactate｜Plasma‑Lyte 148"})
  assert.match(p.focused,/"Ringer's lactate"\[tiab\]/)
  assert.match(p.focused,/"Plasma-Lyte 148"\[tiab\]/)
  assert.throws(()=>plan({...example,i:"平衡液|Ringer's lactate OR placebo"}))
  assert.throws(()=>plan({...example,i:'平衡液|saline" [pt]'}))
})
test('only medical terms go to the remote endpoint',async()=>{
  const calls=[]
  await search({...example,question:'教学问题 ABCxyz'},undefined,async(path,params)=>{
    calls.push(params)
    return mock(path)
  })
  assert.equal(calls.length,2)
  assert.doesNotMatch(JSON.stringify(calls),/ABCxyz|教学/)
  assert.equal(calls[1].id,'11')
})
test('privacy signals are rejected before any network call',async()=>{
  for (const question of ['患者王某', '住院号 00001','12345678901','MRN: 22','12床','test@example.com','身份证号']) {
    await assert.rejects(search({...example,question},undefined,()=>assert.fail()), /身份信息/)
  }
})
test('rejects injected PubMed operators, fields and unbounded requests',async()=>{
  for(const i of ['干预|drug[tiab]','干预|a OR b','干预|x|a|b|c','单一中文词'])
    assert.throws(()=>plan({...example,i}))
  await assert.rejects(search({...example,limit:16}),/数量/)
})
test('preview never calls PubMed',async()=>{
  assert.equal((await search({...example,mode:'preview'},undefined,()=>assert.fail())).preview,true)
})
test('zero hits widens once and reports the search trail',async()=>{
  let n=0
  const r=await search(example,undefined,async(path)=>path==='esearch'?(n++?ids('11'):ids()):xml)
  assert.deepEqual(r.history.map(h=>h.scope),['focused','broad'])
  assert.equal(r.papers.length,1)
})
test('zero hits cannot produce a conclusion',async()=>{
  const r=await search({...example,mode:'focused'},undefined,async()=>ids())
  assert.equal(r.history.length,1)
  assert.throws(()=>makeCard(r,{}),/摘要/)
})
test('XML order, entities, metadata and retraction exclusion',()=>{
  assert.equal(result.papers.length,2)
  const p=result.papers[0]
  assert.deepEqual([p.title,p.doi,p.year,p.journal,p.sections[0].label],['One two & three','10.1010/test','2024','J Example','RESULTS'])
  assert.equal(p.sections.length,2)
  assert.throws(()=>parsePubmed('<bad>'))
})
test('missing abstracts, duplicate IDs and unrequested papers excluded',async()=>{
  const r=await search(example,undefined,async path=>path==='esearch'?ids('13','12','13'):xml)
  assert.deepEqual(r.papers.map(p=>p.pmid),['13'])
  await assert.rejects(search(example,undefined,async path=>path==='esearch'?ids('11'):'<PubmedArticleSet/>'),/无可核查/)
})
test('network failure and malformed responses stay explicit',async()=>{
  await assert.rejects(search(example,undefined,async()=>{throw Error('offline')}),/offline/)
  await assert.rejects(search(example,undefined,async()=>'{}'),/有效记录/)
})
test('PMID must be in search results',()=>assert.throws(()=>card({pmid:'99'}),/PMID/))
test('invented excerpt rejected',()=>assert.throws(()=>card({quote:'Not reported in the abstract.'}),/未命中/))
test('invented rate rejected',()=>assert.throws(()=>card({claim:'发生率 88.7%'}),/数字/))
test('thousands separators are normalized on both sides, without dropping units',()=>{
  const quote='The review included 35,884 participants, with a rate of 16.5 %.'
  const study = {...result,papers:[{...result.papers[0],sections:[{label:'Results',text:quote}]}]}
  const build=claim=>makeCard(study,{findings:[{...finding,quote,claim}],followup:'下一问？'})
  for (const value of ['35,884','35884','35，884']) assert.ok(build(value+' 人，发生率 16.5%'))
  for (const bad of ['35,885 人','884 人','35 人','16.5 人','35884%']) assert.throws(()=>build(bad),/数字/)
})

function pair() {
  const one = {...result,papers:[result.papers[0]],history:[{scope:'focused',term:'a',count:1,ids:['11']}]}
  const two = {...result,papers:[result.papers[1]],history:[{scope:'focused',term:'b',count:0,ids:[]},{scope:'broad',term:'c',count:1,ids:['13']}]}
  return new Map([['primary',one],['other',two]])
}
test('same-question searches retain evidence links and a zero-hit step',()=>{
  const args={searchId:'primary',findings:[finding,{...finding,pmid:'13',searchId:'other'}],followup:'时间窗？'}
  const combined=makeCard(assembleEvidence(pair(),args),args)
  assert.deepEqual(combined.history.map(h=>h.cited),[['11'],undefined,['13']])
  assert.match(markdown(combined),/检索 2 · 宽检索/)
  assert.match(html(combined),/本卡引用 PMID/)
  assert.equal(combined.findings.length,2)
})
test('implicit same-question lookup does not fetch or duplicate a source',()=>{
  const args={searchId:'primary',findings:[{...finding,pmid:'13'},{...finding,pmid:'13'}]}
  const r=assembleEvidence(pair(),args)
  assert.deepEqual(r.papers.map(p=>p.pmid),['13'])
  assert.equal(r.history.length,3)
})
test('do not mix unrelated topics or silently replace an explicit source',()=>{
  const cache=pair()
  const args={searchId:'primary',findings:[{...finding,pmid:'13'}]}
  cache.get('other').question='房颤与卒中'
  assert.throws(()=>assembleEvidence(cache,args),/PMID/)
  for (const searchId of ['other','missing','primary']) {
    args.findings[0].searchId=searchId
    assert.throws(()=>assembleEvidence(cache,args),/同一个问题|PMID/)
  }
})
test('card links to original study, includes short quote and limitation',()=>{
  const c=card()
  assert.ok(markdown(c).includes('https://pubmed.ncbi.nlm.nih.gov/11/'))
  assert.ok(markdown(c).includes(phrase))
  assert.match(markdown(c),/仅为教学示例/)
})
test('HTML payload cannot terminate its script and JavaScript parses',()=>{
  const c=card()
  c.findings[0].title='</script><script>injected()</script>'
  const output=html(c)
  assert.equal(output.match(/<script>/g).length,1)
  assert.equal(output.match(/<\/script>/g).length,1)
  new Script(output.split('<script>')[1].split('</script>')[0])
})
test('fixed demo is labelled and includes both articles',()=>{
  const md=markdown(demoCard())
  assert.match(md,/固定教学示例/)
  for(const s of studies) assert.ok(md.includes(s.pmid))
})

function harness() {
  const tools={}
  const skills={}
  apply({tools:{register:t=>tools[t.name]=t},skills:{register:s=>skills[s.name]=s}})
  return {tools,skills}
}
const exec = {agent:{session:{}}}
test('DSH tool schemas, skill registration, demo without write access',async()=>{
  const {tools,skills}=harness()
  assert.equal(Object.keys(tools).length,5)
  assert.match(skills.ward2paper.content,/ward_search/)
  const d=await tools.ward_demo.execute({},exec)
  assert.deepEqual(d.files,[])
  assert.ok((await tools.ward_search.execute({...example,mode:'preview'},exec)).preview)
  await assert.rejects(tools.ward_search.execute({},exec))
})
test('a card cannot use a different session’s search',async()=>{
  const {tools}=harness()
  const orig=globalThis.fetch
  try {
    globalThis.fetch=async url=>new Response(url.pathname.endsWith('esearch.fcgi')?ids('11'):xml)
    const result=await tools.ward_search.execute({...example,source:'pubmed'},exec)
    assert.deepEqual(JSON.parse(JSON.stringify(result)),result,'DSH requires lossless JSON for articles without a PMCID')
    const {searchId}=result
    const args={searchId,findings:[finding],followup:'后续研究？'}
    assert.match((await tools.ward_card.execute(args,exec)).markdown,/14.3%/)
    await assert.rejects(tools.ward_card.execute(args,{agent:{session:{}}}),/其他会话/)
  } finally {globalThis.fetch=orig}
})
test('a symlink in place of the note folder stops export',async()=>{
  let demo
  apply({skills:{register(){}},tools:{register:t=>{if(t.name==='ward_demo')demo=t}},
    workingDirectory:{ensure:async()=>'.'},fs:{lstat:async()=>({type:'symlink'})}})
  await assert.rejects(demo.execute({save:true},exec),/链接/)
})
test('after nine related searches the first study remains usable with the ninth',async()=>{
  const {tools}=harness()
  const original=globalThis.fetch
  let count=0
  try {
    globalThis.fetch=async url=>new Response(url.pathname.endsWith('esearch.fcgi')
      ? ids(++count===1?'11':'13') : xml)
    const first=await tools.ward_search.execute({...example,source:'pubmed'},exec)
    let latest
    for(let n=2;n<=9;n++)
      latest=await tools.ward_search.execute({...example,source:'pubmed',o:'结局|kidney|renal '+n},exec)
    assert.ok(latest.related.some(r=>r.searchId===first.searchId))
    assert.match(latest.nextStep,/停止扩展检索/)
    const out=await tools.ward_card.execute({
      searchId:first.searchId,findings:[finding,{...finding,pmid:'13',searchId:latest.searchId}],
      followup:'主要终点是什么？'
    },exec)
    assert.match(out.markdown,/本卡引用 PMID　11/)
    assert.match(out.markdown,/本卡引用 PMID　13/)
  } finally { globalThis.fetch=original }
})
