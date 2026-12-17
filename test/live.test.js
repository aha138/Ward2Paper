import test from 'node:test'
import assert from 'node:assert/strict'
import { search } from '../src/pubmed.js'
import { makeCard } from '../src/card.js'
import { example, studies } from '../src/example.js'
import { research } from '../src/sources.js'
import { readFulltext } from '../src/fulltext.js'

test('ICU query retrieves two independently checked studies; exact abstracts support demo excerpts',async()=>{
  const r=await search({...example,limit:8})
  console.log('ICU', r.history[0].count, r.papers.map(x=>x.pmid))
  for (const s of studies) {
    const paper=r.papers.find(p=>p.pmid===s.pmid)
    assert.ok(paper,'search ranking changed, check PMID '+s.pmid)
    assert.equal(paper.doi,s.doi)
    assert.equal(paper.title,s.title)
  }
  assert.equal(makeCard(r,{findings:studies,followup:'时间窗是否一致？'}).findings.length,2)
})
test('atrial fibrillation search retrieves ARISTOTLE',async()=>{
  const r=await search({question:'房颤患者预防卒中',p:'房颤|atrial fibrillation',i:'阿哌沙班|apixaban',
    c:'华法林|warfarin',o:'卒中|stroke',study:'trial',limit:8})
  console.log('AF',r.history[0].count,r.papers.map(x=>x.pmid))
  assert.ok(r.papers.some(p=>p.pmid==='21870978'))
})
test('PMC supplies a real RCT results section and a working text match',async()=>{
  const r=await research({...example,source:'pubmed',limit:4})
  const p=r.papers.find(p=>p.pmid==='29485925')
  assert.equal(p.pmcid,'PMC5846085')
  const primary=p.sections.find(s=>s.source==='fulltext' && /primary outcome/i.test(s.label) && s.text.includes('14.3%'))
  assert.ok(primary)
  const card=makeCard(r,{findings:[{pmid:p.pmid,evidence:'fulltext',quote:primary.text.slice(0,110),
    claim:'主要结局发生率为 14.3% 和 15.4%。'}],followup:'各组成结局的差异如何？'})
  assert.match(card.findings[0].articleUrl,/PMC5846085\/#/)
})
test('formal guideline search and recommendation table in the article body',async()=>{
  const r=await research({question:'房颤抗凝指南',p:'房颤|atrial fibrillation',study:'guideline',source:'pubmed',fullText:false,limit:6})
  const p=r.papers.find(x=>x.pmid==='38033089')
  assert.equal(p.kind,'guideline')
  const passage=await readFulltext(p,r.pico,'DOACs are recommended over warfarin')
  assert.ok(passage.sections.some(s=>s.table && s.url.includes('PMC11095842/') && s.text.includes('DOACs are recommended over warfarin')))
})
test('PMC body index, Crossref metadata and trial registry are live',async()=>{
  const r=await research({question:'房颤卒中预防',p:'房颤|atrial fibrillation',i:'阿哌沙班|apixaban',c:'华法林|warfarin',
    o:'卒中|stroke',study:'trial',source:'multi',guidelines:false,fullText:false,limit:4})
  console.log(r.history.map(h=>[h.source,h.count]),r.issues)
  assert.ok(r.history.some(h=>h.source==='PMC' && h.ids.length>0))
  assert.ok(r.leads.crossref.some(x=>x.doi))
  assert.ok(r.leads.registry.some(x=>x.id.startsWith('NCT')))
})
