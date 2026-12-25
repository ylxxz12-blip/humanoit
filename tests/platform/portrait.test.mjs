import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {webServer} from '../../deploy/web.mjs'
import {portraitRoutes} from '../../scripts/portrait.mjs'

test('local portrait jobs isolate inputs, validate origins and release private files',async t=>{
  let root,painted=0,groomed=0
  const portrait=portraitRoutes(async dir=>{
    root=dir
    assert.equal(await readFile(join(dir,'upload'),'utf8'),'photo')
    await mkdir(join(dir,'face'))
    await writeFile(join(dir,'face','preview.png'),'preview')
  },async(dir,data)=>{
    assert.equal(dir,root)
    assert.deepEqual(JSON.parse(data),{points:{}})
    await mkdir(join(dir,'face','revision'))
    await writeFile(join(dir,'face','revision','refined.glb'),'mesh')
    return {name:'revision',changed:true}
  },async dir=>{
    painted++
    await writeFile(join(dir,'portrait.glb'),'textured')
    return {held_out:85}
  },async dir=>{
    groomed++
    await writeFile(join(dir,'hair.glb'),'hair')
    await writeFile(join(dir,'styled.glb'),'together')
    return {components:['Hair.Sweep']}
  })
  const server=webServer({portrait})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const base=origin+'/portrait/'
  const post=(path,body,from=origin)=>fetch(base+path,{method:'POST',headers:{origin:from,'X-Portrait':'1'},body})
  assert.equal((await post('new','photo','https://example.com')).status,403)
  assert.equal((await post('new','')).status,413)
  const {id}=await (await post('new','photo')).json()
  const preview=await fetch(base+id+'/preview.png')
  assert.equal(await preview.text(),'preview')
  assert.match(preview.headers.get('cache-control'),/no-store/)
  assert.equal((await fetch(base+id+'/upload')).status,403)
  assert.equal((await fetch(base+id+'/refined.glb')).status,404)
  assert.equal((await fetch(base+id+'/portrait.glb')).status,404)
  assert.equal((await post(id+'/detail',null,'https://example.com')).status,403)
  assert.equal((await post(id+'/hair')).status,409)
  assert.equal((await fetch(base+id+'/hair.glb')).status,404)
  for(let i=0;i<2;i++)assert.deepEqual(await (await post(id+'/detail')).json(),{held_out:85})
  for(let i=0;i<2;i++)assert.deepEqual(await (await post(id+'/hair')).json(),{components:['Hair.Sweep']})
  assert.equal(painted,1)
  assert.equal(groomed,1)
  assert.equal(await (await fetch(base+id+'/hair.glb')).text(),'hair')
  assert.equal(await (await fetch(base+id+'/styled.glb')).text(),'together')
  assert.equal((await fetch(base+id+'/hair.json')).status,403)
  assert.equal(await (await fetch(base+id+'/portrait.glb')).text(),'textured')
  assert.equal((await fetch(base+id+'/features.npz')).status,403)
  assert.equal((await post(id+'/refine','x'.repeat(16385))).status,413)
  assert.deepEqual(await (await post(id+'/refine','{"points":{}}')).json(),{changed:true})
  assert.equal(await (await fetch(base+id+'/refined.glb')).text(),'mesh')
  assert.equal((await post(id+'/refine','{}')).status,409)
  assert.equal((await post(id+'/delete')).status,200)
  await assert.rejects(readFile(join(root,'upload')),{code:'ENOENT'})
  assert.equal((await fetch(base+id+'/preview.png')).status,403)
})
