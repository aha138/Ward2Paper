/**
 * Integration test. Use an isolated DSH_HOME containing a headless profile
 * with the packaged plugin installed. No model credentials are needed.
 */
import http from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { example, studies } from '../src/example.js'

const home = process.env.DSH_HOME
assert.ok(home && process.env.DSH_BIN, 'Set DSH_HOME (isolated) and DSH_BIN (path to lib/bin.js)')
const cwd = await mkdtemp(path.join(tmpdir(), 'ward-test-'))
let turn = 0
let failure
const server = http.createServer(async(req,res)=>{
  try {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    const data = JSON.parse(body)
    if (!data.tools?.length) return res.writeHead(400).end('No auxiliary requests in this test')
    const tools = data.tools.map(t=>t.name)
    const previous = data.messages.at(-1).content
    const text = JSON.stringify(previous)
    const history = JSON.stringify(data.messages)
    console.log('step',turn,tools.filter(x=>x.startsWith('ward_')),text.slice(0,135))
    assert.ok(tools.includes('ward_search') && tools.includes('ward_card') && tools.includes('ward_fulltext') &&
      tools.includes('ward_library') && tools.includes('ward_demo'))
    if (turn===0) assert.ok(history.includes('ward2paper') || JSON.stringify(data.system).includes('ward2paper'))
    if (previous[0].is_error) throw Error(text.slice(0,500))
    const id = history.replaceAll('\\','').match(/"searchId":"([^"]+)"/)?.[1]
    const steps = [
      ['ward_search', {...example,source:'pubmed'}],
      ['ward_card', {searchId:id, findings:studies.map(({claim,pmid,quote,limit})=>({claim,pmid,quote,limit})),
        followup:'不同研究的肾脏结局可以直接比较吗？',save:true}],
      ['ward_library',{keyword:'重症'}],
      ['ward_demo',{}]
    ]
    if (turn===1) assert.ok(id, text.slice(0,300))
    if (turn===2) assert.match(text,/\.html/)
    if (turn===3) assert.match(text,/\.md/)
    if (turn===4) assert.match(text,/固定教学示例/)
    const step = steps[turn++]
    res.writeHead(200,{'Content-Type':'text/event-stream'})
    const emit = (type, payload) => res.write('event: '+type+'\ndata: '+JSON.stringify({type,...payload})+'\n\n')
    emit('message_start',{message:{id:'mock'+turn,type:'message',role:'assistant',content:[],model:data.model,
      stop_reason:null,stop_sequence:null,usage:{input_tokens:100,output_tokens:0}}})
    emit('content_block_start',{index:0,content_block:step?
      {type:'tool_use',id:'tool'+turn,name:step[0],input:{}}:{type:'text',text:''}})
    emit('content_block_delta',{index:0,delta:step?
      {type:'input_json_delta',partial_json:JSON.stringify(step[1])}:{type:'text_delta',text:'WARD_OK'}})
    emit('content_block_stop',{index:0})
    emit('message_delta',{delta:{stop_reason:step?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:20}})
    emit('message_stop',{})
    res.end()
  } catch(e) {
    failure=e
    console.error(e)
    res.writeHead(400).end('Invalid test')
  }
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const child = spawn(process.execPath,[path.resolve(process.env.DSH_BIN),'headless','--approval-policy','never','Test Ward2Paper on public abstracts and save a study note'],{
  cwd,env:{ ...process.env,DSH_HOME:path.resolve(home),DEEPSEEK_API_KEY:'test-fixture-only',
    DEEPSEEK_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1/messages' },
  timeout:110000
})
let stdout = ''
child.stdout.on('data',chunk=>stdout+=chunk)
child.stderr.pipe(process.stderr)
const [code]=await once(child,'exit')
server.close()
if (failure) throw failure
assert.equal(code,0,stdout)
assert.equal(turn,5)
assert.match(stdout,/WARD_OK/)
const base=path.join(cwd,'Ward2Paper-notes')
const files = await readdir(base)
assert.equal(files.length,2)
for(const file of files) {
  const body = await readFile(path.join(base,file),'utf8')
  for (const s of studies) assert.ok(body.includes(s.pmid))
}
console.log('WARD_OK · DSH + 5 tools registered + real PubMed + 2 files · simulated model. Output:',base)
