// Local editor only. No uploaded name or client-supplied path reaches the filesystem.
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {lstat,mkdtemp,open,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {portraitStages} from '../src/portrait/refinement-stages.js'

const root=fileURLToPath(new URL('../../',import.meta.url))
const envRoot=join(root,'.human-env')
const execute=promisify(execFile)
const targets=new Map(portraitStages.map(target=>[target.key,target]))
const types=new Map([
  ['annotate.html','text/html; charset=utf-8'],['preview.png','image/png'],['reference.png','image/png'],
  ['styled.glb','model/gltf-binary'],['hair.glb','model/gltf-binary'],
  ['detail.glb','model/gltf-binary'],['portrait.glb','model/gltf-binary'],
  ['baseline.glb','model/gltf-binary'],['refined.glb','model/gltf-binary'],
  ['parameters.npz','application/octet-stream'],['before.png','image/png'],['after.png','image/png']
])

async function python(name,project,module,args){
  const cache=join(envRoot,'cache')
  const options={
    cwd:join(root,project),timeout:1200000,maxBuffer:2**20,
    env:{...process.env,GNM_CACHE_DIR:join(cache,'gnm/models'),XDG_CACHE_HOME:cache,
      MPLCONFIGDIR:join(cache,'matplotlib'),KERAS_HOME:join(cache,'keras'),OMP_NUM_THREADS:'2'}
  }
  await execute(join(envRoot,name,'bin/python'),['-B','-m',module,...args],options)
}
const ahmr=(...args)=>python('ahmr','HumanReconstruct','ahmr',args)
async function prepare(dir){
  await python('gnm','GNM','gnm.prediction.examples.export_head',[dir])
  await ahmr('prepare','--mesh',join(dir,'head.obj'),'--image',join(dir,'portrait.png'),'--job',join(dir,'face'))
}

async function refine(dir,marks){
  const face=join(dir,'face')
  const name=randomUUID()
  const path=join(dir,'marks.json')
  await writeFile(path,marks)
  await ahmr('refine','--job',face,'--marks',path,'--name',name)
  const report=JSON.parse(await readFile(join(face,name,'report.json'),'utf8'))
  return {name,changed:report.status==='SUCCEEDED'}
}

function failure(error,stage){
  const log=error.stderr||''
  if(targets.has(stage))return error.killed?'分阶段精修超时，请检查可用内存。':
    '未能完成分阶段精修。请检查 HumanReconstruct 版本与 GNM 环境，原头模仍可下载。'
  if(/403|download|urlopen|HTTP Error/i.test(log))return 'GNM 模型下载失败，请检查 Hugging Face 与 CDN 访问权限。'
  if(/Expected exactly one face/.test(log))return '请换用一张清晰的单人正面照。'
  if(/UnidentifiedImageError|DecompressionBomb|24 megapixels/.test(log))return '请使用 2400 万像素以内的 JPG 或 PNG 静态图。'
  if(error.code==='ENOENT')return '未找到 Python 环境或项目，请检查三个仓库和 .human-env。'
  if(error.killed)return '处理超时，请检查模型缓存与可用内存。'
  if(stage==='static-hair')return '未能重建静态盘发。请确认正面照中发际线和两侧发型清楚，并检查 HumanReconstruct 版本。原头模仍可下载。'
  if(stage==='hair')return '无法生成后梳发型，请使用发际线清楚、深色头发的正面照。'
  if(stage==='detail')return '精修失败，请确认双眼睁开、五官清晰且完整入镜，并检查 GNM 环境。'
  const reason=log.match(/^AHMR: ([^\n]+)/m)?.[1]
  if(reason&&!reason.includes('/')&&reason.length<150)return reason
  return stage==='refine'?'精修未成功，请检查对应点是否落在模型表面。':'建模失败，请检查 GNM 和 Blender 环境。'
}

async function body(req,max){
  const chunks=[]
  let total=0
  for await(const chunk of req){
    total+=chunk.length
    if(total>max)return null
    chunks.push(chunk)
  }
  return total?Buffer.concat(chunks):null
}

async function detail(dir){
  await python('gnm','HumanReconstruct','ahmr.gnm_portrait',[dir])
  return JSON.parse(await readFile(join(dir,'detail.json'),'utf8'))
}

async function hairstyle(dir){
  await python('gnm','HumanReconstruct','ahmr.swept_hair',[dir])
  return JSON.parse(await readFile(join(dir,'hair.json'),'utf8'))
}

function refineThrough(dir,stage){
  return python('gnm','HumanReconstruct','ahmr.portrait_refine',[dir,'--through',String(stage)])
}

function staticHair(dir,stage,out){
  return python('gnm','HumanReconstruct','ahmr.static_hair',['--job',dir,'--stage',stage,'--out',out])
}

// Publish a result only after its own complete set of outputs has been written.
async function readResult(folder,metadata,files){
  if(!(await lstat(folder)).isDirectory())throw Error('Missing stage directory')
  const models=new Map()
  for(const name of [metadata,...files]){
    const path=join(folder,name)
    const file=await lstat(path)
    if(!file.isFile()||!file.size)throw Error('Incomplete stage')
    if(name!==metadata)models.set(name,path)
  }
  return {models,metadata,report:JSON.parse(await readFile(join(folder,metadata),'utf8'))}
}

async function stageResult(dir,{key,stage,skin}){
  const result=await readResult(join(dir,key),'report.json',skin?['white.glb','skin.glb']:['white.glb'])
  if(result.report?.stage!==stage||!Array.isArray(result.report.stages))throw Error('Invalid stage report')
  return result
}

async function hairResult(dir,stage,generate){
  // Keep each fit independent of the legacy hair library and of incomplete attempts.
  const out=await mkdtemp(join(dir,'static-hair-'))
  try{
    await generate(dir,stage,out)
    const result=await readResult(out,'hair.json',['hair.glb','styled.glb'])
    if(result.report?.stage!==stage)throw Error('Mismatched hair result')
    return result
  }catch(error){
    await rm(out,{recursive:true,force:true})
    throw error
  }
}

export function portraitRoutes(build=prepare,solve=refine,paint=detail,groom=hairstyle,through=refineThrough,fitHair=staticHair){
  const jobs=new Map()
  let running=false
  async function discard(id,job){
    jobs.delete(id)
    clearTimeout(job.timer)
    if(job.active)job.remove=true
    else await rm(job.dir,{recursive:true,force:true})
  }
  return async(req,res)=>{
    const host=req.headers.host
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('X-Frame-Options','SAMEORIGIN')
    res.setHeader('Referrer-Policy','no-referrer')
    const reply=(status,data)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data))
    const fail=(status,error)=>reply(status,{error})
    if(!['127.0.0.1','localhost'].some(h=>host===h+':'+req.socket.localPort))return fail(403,'仅支持本地编辑器。')
    const parts=req.url.split('/')
    const id=parts[2],key=parts[3]
    const job=jobs.get(id)
    const target=targets.get(key)
    const hairStage=key==='static-hair'&&(parts[4]==='detail'||targets.has(parts[4]))?parts[4]:null
    if(req.method==='GET'&&job&&((target&&parts.length===5)||(hairStage&&parts.length===6))){
      const result=hairStage?job.staticHair.get(hairStage):job.stages.get(target.stage)
      if(!result)return fail(404,'此版本尚未生成。')
      const name=parts.at(-1)
      if(name===result.metadata)return reply(200,result.report)
      const filename=result.models.get(name)
      if(!filename)return fail(404,'文件不可用。')
      // GLBs can be large. An open handle also survives cleanup during a download.
      const file=await open(filename,'r').catch(()=>null)
      if(!file)return fail(404,'文件不可用。')
      res.writeHead(200,{'Content-Type':'model/gltf-binary'})
      return pipeline(file.createReadStream(),res).catch(()=>res.destroy())
    }
    if(req.method==='GET'&&parts.length===4&&job&&types.has(key)){
      const result=['before.png','after.png','refined.glb'].includes(key)
      if(result&&!job.result)return fail(404,'暂无结果。')
      const hair=['hair.glb','styled.glb'].includes(key)
      if(hair&&!job.hair)return fail(404,'暂无发型。')
      const detailed=['detail.glb','portrait.glb'].includes(key)
      if(detailed&&!job.detail)return fail(404,'暂无贴图结果。')
      const folder=hair||detailed||key==='parameters.npz'?job.dir:join(job.dir,'face',result?job.result:'')
      try{
        const bytes=await readFile(join(folder,key))
        return res.writeHead(200,{'Content-Type':types.get(key)}).end(bytes)
      }catch{return fail(404,'文件不可用。')}
    }
    if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['x-portrait']!=='1')
      return fail(403,'只接受编辑器内请求。')
    if(parts.length===4&&key==='delete'&&job){
      await discard(id,job)
      return reply(200,{deleted:true})
    }
    const fresh=req.url==='/portrait/new'
    if(!fresh&&(!job||parts.length!==(hairStage?5:4)))return fail(404,'任务已过期或路径无效。')
    if(!fresh&&!target&&!hairStage&&!['refine','detail','hair'].includes(key))return fail(404,'未知的任务或精修版本。')
    if(running||fresh&&jobs.size>=4)return fail(409,'已有任务在运行或等待处理，请稍后重试。')
    running=true
    let dir
    try{
      if(job)job.active=true
      if(hairStage){
        const ready=hairStage==='detail'?job.detail:job.stages.has(targets.get(hairStage).stage)
        if(!ready)return fail(409,'请先完成相应版本的头模精修。')
        if(!job.staticHair.has(hairStage)){
          const result=await hairResult(job.dir,hairStage,fitHair)
          if(job.remove)return fail(404,'任务已清理。')
          job.staticHair.set(hairStage,result)
        }
        return reply(200,job.staticHair.get(hairStage).report)
      }
      if(target){
        if(!job.stages.has(target.stage)){
          await through(job.dir,target.stage)
          job.stages.set(target.stage,await stageResult(job.dir,target))
        }
        if(job.remove)return fail(404,'任务已清理。')
        return reply(200,job.stages.get(target.stage).report)
      }
      if(key==='hair'){
        if(!job.detail)return fail(409,'请先完成五官拟合。')
        if(!job.hair)job.hair=await groom(job.dir)
        return reply(200,job.hair)
      }
      if(key==='detail'){
        if(!job.detail)job.detail=await paint(job.dir)
        return reply(200,job.detail)
      }
      const bytes=await body(req,fresh?12*1024*1024:16384)
      if(!bytes)return fail(413,'文件为空或过大。')
      if(fresh){
        dir=await mkdtemp(join(tmpdir(),'humanoit-portrait-'))
        await writeFile(join(dir,'upload'),bytes)
        await build(dir)
        if(res.destroyed)return
        const token=randomUUID()
        const entry={dir,stages:new Map(),staticHair:new Map()}
        entry.timer=setTimeout(()=>discard(token,entry).catch(()=>{}),3600000).unref()
        jobs.set(token,entry)
        dir=null
        return reply(200,{id:token})
      }
      if(job.result)return fail(409,'此任务已精修。')
      const result=await solve(job.dir,bytes)
      job.result=result.name
      return reply(200,{changed:result.changed})
    }catch(error){
      return fail(422,failure(error,key))
    }finally{
      running=false
      if(job)job.active=false
      if(dir||job?.remove)await rm(dir||job.dir,{recursive:true,force:true})
    }
  }
}
