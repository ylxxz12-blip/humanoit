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

async function stagedJob(t,through,paint,groom){
  let root
  const portrait=portraitRoutes(async dir=>{
    root=dir
    await mkdir(join(dir,'face'))
    await writeFile(join(dir,'face','baseline.glb'),'original GNM')
  },undefined,paint,groom,through)
  const server=webServer({portrait})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const base=origin+'/portrait/'
  const submit=(url,from=origin)=>fetch(url,{method:'POST',headers:{origin:from,'X-Portrait':'1'}})
  const {id}=await (await fetch(base+'new',{method:'POST',headers:{origin,'X-Portrait':'1'},body:'synthetic'})).json()
  const job=base+id+'/'
  const post=(path,from)=>submit(job+path,from)
  t.after(async()=>{
    await post('delete')
    server.close()
  })
  return {root,post,get:path=>fetch(job+path)}
}

async function stageFiles(dir,stage,{reported=stage,skin=stage>=15}={}){
  const folder=join(dir,'refine-v'+stage)
  await mkdir(folder,{recursive:true})
  await writeFile(join(folder,'report.json'),JSON.stringify({stage:reported,stages:[stage]}))
  await writeFile(join(folder,'white.glb'),'white-'+stage)
  if(skin)await writeFile(join(folder,'skin.glb'),'skin-'+stage)
  await writeFile(join(folder,'private.npy'),'unpublished')
}

test('stages are allowlisted, cache separately, and do not consume the hair input',async t=>{
  const calls=[]
  let painted=0
  const {get,post,root}=await stagedJob(t,async(dir,stage)=>{
    calls.push(stage)
    // Even an unexpected extra model must stay private in the white-only stages.
    await stageFiles(dir,stage,{skin:true})
  },async dir=>{
    painted++
    await writeFile(join(dir,'portrait.glb'),'classic')
    return {held_out:10}
  },async dir=>{
    assert.equal(await readFile(join(dir,'portrait.glb'),'utf8'),'classic')
    return {components:['hair']}
  })
  const target='refine-v18'
  assert.equal((await post(target,'https://example.org')).status,403)
  for(const invalid of ['refine-v7','refine-v19','refine-v08','refine-v9.0','refine-v18?path=secret','refine-v8/sub']){
    assert.equal((await post(invalid)).status,404)
  }
  assert.deepEqual(calls,[])
  assert.equal((await get(target+'/white.glb')).status,404)
  for(const n of [18,8,9,10,11,12,13,14,15,16,17]){
    const key='refine-v'+n
    const expected={stage:n,stages:[n]}
    for(let i=0;i<2;i++)assert.deepEqual(await (await post(key)).json(),expected)
    assert.deepEqual(await (await get(key+'/report.json')).json(),expected)
    const white=await get(key+'/white.glb')
    assert.match(white.headers.get('cache-control'),/no-store/)
    assert.equal(white.headers.get('cross-origin-resource-policy'),'same-origin')
    assert.equal(white.headers.get('content-type'),'model/gltf-binary')
    assert.equal(await white.text(),'white-'+n)
    const skin=await get(key+'/skin.glb')
    if(n>=15)assert.equal(await skin.text(),'skin-'+n)
    else assert.equal(skin.status,404)
    assert.equal((await get(key+'/private.npy')).status,404)
  }
  assert.deepEqual(calls,[18,8,9,10,11,12,13,14,15,16,17])
  assert.equal(painted,0)
  assert.equal((await post('hair')).status,409)
  assert.equal((await post('detail')).status,200)
  assert.equal((await post('hair')).status,200)
  assert.equal(painted,1)
  assert.equal(await (await get('baseline.glb')).text(),'original GNM')
  assert.equal(await (await get(target+'/white.glb')).text(),'white-18')
  assert.equal(await (await get('portrait.glb')).text(),'classic')
  assert.equal((await post('delete')).status,200)
  assert.equal((await get(target+'/white.glb')).status,403)
  await assert.rejects(readFile(join(root,target,'white.glb')),{code:'ENOENT'})
})

test('failed, mismatched, or incomplete stages stay private and can be retried',async t=>{
  let attempts=0
  const {get,post,root}=await stagedJob(t,async(dir,n)=>{
    if(++attempts===1)throw Object.assign(Error('failed'),{stderr:'AHMR: '+dir})
    if(attempts===2)return stageFiles(dir,n,{skin:false})
    await stageFiles(dir,n,{reported:attempts===3?8:n})
  })
  for(let i=0;i<3;i++){
    const failed=await post('refine-v18')
    assert.equal(failed.status,422)
    assert.equal((await failed.text()).includes(root),false)
    assert.equal((await get('refine-v18/white.glb')).status,404)
    assert.equal((await get('refine-v18/report.json')).status,404)
  }
  assert.equal((await post('refine-v18')).status,200)
  assert.equal(await (await get('refine-v18/skin.glb')).text(),'skin-18')
  assert.equal(attempts,4)
})

test('a running stage holds the job lock and defers deletion until completion',async t=>{
  const started=Promise.withResolvers(),done=Promise.withResolvers()
  const {get,post,root}=await stagedJob(t,async(dir,n)=>{
    await stageFiles(dir,n)
    started.resolve()
    await done.promise
  })
  const pending=post('refine-v8')
  await started.promise
  try{
    assert.equal((await get('refine-v8/white.glb')).status,404)
    assert.equal((await post('refine-v17')).status,409)
    assert.equal((await post('detail')).status,409)
    assert.equal((await post('delete')).status,200)
    assert.equal((await get('refine-v8/white.glb')).status,403)
    assert.equal(await readFile(join(root,'upload'),'utf8'),'synthetic')
  }finally{done.resolve()}
  assert.equal((await pending).status,404)
  for(let i=0;i<100;i++){
    try{await readFile(join(root,'upload'))}
    catch(error){assert.equal(error.code,'ENOENT');return}
    await new Promise(resolve=>setTimeout(resolve,10))
  }
  assert.fail('Deleted job was not cleaned up')
})
