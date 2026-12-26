// Browser integration test with synthetic curved patches. Never reads a DAZ
// file or the host filesystem in the page. The file picker returns test OPFS.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {unzipSync} from 'fflate'
import {linearPng} from '../../src/platform/linear-png.js'
import {readMorph} from '../../src/portrait-transfer/g2.js'
import {motionPath} from '../../src/portrait-transfer/person-motion.js'
import {reviewPath,reviewSource} from '../../src/portrait-transfer/portrait-review.js'

function surface(bump){
  const positions=[],index=[],locked=[]
  const at=(x,y)=>(y+20)*41+x+20
  for(let j=-20;j<=20;j++)for(let i=-20;i<=20;i++){
    const x=.004*i,y=.005*j,k=at(i,j)
    positions.push(x,y,.10-27*x*x+bump*Math.exp(-9000*(x*x+y*y)))
    locked.push(j===-20?1:0)
    if(i>-20&&j>-20)index.push(k-42,k-41,k,k-42,k,k-1)
  }
  return {positions:Float64Array.from(positions),index:Uint32Array.from(index),locked:Uint8Array.from(locked),
    eyes:[[at(-12,6),at(-4,6)],[at(4,6),at(12,6)]],face:[at(0,0)],
    lips:[at(-6,-6),at(6,-6),at(0,-4),at(0,-8)]}
}

const root=fileURLToPath(new URL('../../',import.meta.url))
const bundle=async options=>(await build({absWorkingDir:root,bundle:true,write:false,minify:true,
  format:'iife',target:'es2022',...options})).outputFiles[0].text
const worker=await bundle({entryPoints:['src/portrait-transfer/worker.js']})
// Red above blue makes a mistaken glTF ↔ DSON vertical flip visible.
const stripes=linearPng(Uint8Array.from({length:32*32*3},(_,i)=>
  i%3===(i<32*16*3?0:2)?220:30),32,32,3)
const app=await bundle({stdin:{resolveDir:root,contents:`
  import {studio} from './src/portrait-transfer/studio.js'
  import {seedMarks,suggestBaseMarks} from './src/portrait-transfer/source.js'
  import {frameFor,raster} from './src/portrait-transfer/view.js'
  const surface=${surface.toString()}
  const source=surface(.015),base=surface(.010)
  if(window.withSkin){
    const uv=new Float32Array(source.index.length*2)
    base.uv=new Float32Array(uv.length)
    base.uvLabel='Synthetic'
    base.materials=Array(base.index.length/3).fill('face')
    if(window.withSkin==='broken')base.materials.fill('neck')
    source.index.forEach((id,k)=>{
      const u=(id%41)/40,v=Math.floor(id/41)/40
      uv[2*k]=u
      uv[2*k+1]=1-v
      // Non-overlapping target square in the central quarter of each axis.
      base.uv[2*k]=.375+u*.25
      base.uv[2*k+1]=.375+v*.25
    })
    source.texture={uv,mime:'image/png',bytes:Uint8Array.of(${stripes.join(',')}),factor:[1,1,1]}
  }
  source.marks=seedMarks(source)
  suggestBaseMarks(source.marks,raster(source,frameFor(source),0,850))
  const url=URL.createObjectURL(new Blob([${JSON.stringify(worker)}],{type:'text/javascript'}))
  studio(document.querySelector('main'),{initial:Promise.resolve({mesh:source,label:'Synthetic'}),
    autoFit:true,makeWorker:()=>new Worker(url),loadBase:async()=>base})
`}})
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'})
async function run(withSkin){
  const page=await browser.newPage({viewport:{width:1280,height:940}})
  page.setDefaultTimeout(180000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    if(route.request().url()==='https://fixture.test/')return route.fulfill({
      contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><main></main>'})
    errors.push(route.request().url())
    return route.abort()
  })
  await page.goto('https://fixture.test/')
  await page.evaluate(async enabled=>{
    window.withSkin=enabled
    const dir=await navigator.storage.getDirectory()
    for(const key of ['Custom','Saves'])await dir.getDirectoryHandle(key,{create:true})
    const test=await dir.getFileHandle('VaM.exe',{create:true})
    const out=await test.createWritable()
    await out.write('Test only')
    await out.close()
    window.showDirectoryPicker=async()=>dir
  },withSkin)
  await page.addStyleTag({path:root+'src/portrait-transfer/studio.css'})
  await page.addScriptTag({content:app})
  await page.locator('[data-file=source]').filter({hasText:'Synthetic'}).waitFor()
  assert.equal(await page.locator('[data-skin-options]').isVisible(),!!withSkin)
  if(withSkin){
    assert(await page.locator('[data-skin]').isChecked())
    assert(!await page.locator('[data-4k]').isChecked())
  }
  await page.locator('[name=base]').setInputFiles({
    name:'patch.dsf',mimeType:'application/octet-stream',buffer:Buffer.from('test only')})
  const status=page.locator('[data-delivery-status]')
  if(withSkin==='broken'){
    await status.filter({hasText:'角色包未完成'}).waitFor()
    assert(await page.locator('[data-character]').isDisabled())
    assert(await page.locator('[data-install]').isDisabled())
    assert(await page.locator('[data-export]').isEnabled())
    assert.match(await page.getByRole('status').innerText(),/贴图转换失败/)
    assert.deepEqual(errors,[])
    await page.close()
    console.log('Failed bake blocks character ZIP and install, preserves separate Morph download')
    return
  }
  await status.filter({hasText:'已生成并校验'}).waitFor().catch(async e=>{
    console.error(await page.getByRole('status').innerText(),await status.textContent(),errors)
    throw e
  })
  assert.equal(await page.locator('.vf-metrics tbody tr').count(),3)
  const mode=page.locator('[data-mode]')
  assert.equal(await mode.isVisible(),withSkin,await page.locator('[data-skin-result]').textContent())
  if(withSkin){
    assert.match(await page.locator('[data-skin-result]').textContent(),/2048 × 2048.*Synthetic/)
    // Read both canvases. Horizontal scan lines also cross the profile,
    // where a fixed centre sample could fall outside the model.
    const contrast=()=>page.locator('.vf-review canvas').evaluateAll(list=>list.slice(0,2).map(el=>{
      const {width:w,height:h}=el
      const ctx=el.getContext('2d')
      return [.25,.75].map(y=>{
        const {data}=ctx.getImageData(0,h*y,w,1)
        let sum=0,count=0
        for(let i=0;i<data.length;i+=4)if(data[i+3]){
          sum+=data[i]-data[i+2]
          count++
        }
        return sum/count
      })
    }))
    const colored=rows=>rows.length===2&&rows.every(([top,bottom])=>top>50&&bottom< -50)
    const front=await contrast()
    assert(colored(front),'Expected red above blue on both preview canvases')
    await mode.click()
    assert((await contrast()).flat().every(v=>Math.abs(v)<10),'White preview still has color')
    await mode.click()
    assert.deepEqual(await contrast(),front)
    for(const id of [1,2]){
      await page.locator('[data-view-id="'+id+'"]').click()
      assert(colored(await contrast()),'Missing colored side view')
    }
  }
  const pending=page.waitForEvent('download')
  await page.locator('[data-character]').click()
  const download=await pending
  assert.equal(download.suggestedFilename(),'PortraitHead-VaM.zip')
  const files=unzipSync(await readFile(await download.path()))
  const coreCount=withSkin?5:4
  assert.equal(Object.keys(files).length,coreCount+(withSkin?2:1))
  assert.equal(reviewPath in files,withSkin)
  assert.equal(await page.locator('[data-review-plugin]').isVisible(),withSkin)
  if(withSkin)assert.equal(new TextDecoder().decode(files[reviewPath]),reviewSource)
  const face='Custom/Atom/Person/Textures/Humanoit/PortraitHead_FaceD.jpg'
  assert.equal(face in files,withSkin)
  const json=key=>JSON.parse(new TextDecoder().decode(files[key]))
  const preset=json('Custom/Atom/Person/Appearance/Preset_PortraitHead.vap')
  const scene=json('Saves/scene/Humanoit/PortraitHead.json')
  for(const entry of [preset,scene.atoms.find(atom=>atom.type==='Person')]){
    assert.equal(entry.storables.find(s=>s.id==='textures')?.faceDiffuseUrl,withSkin?face:undefined)
  }
  if(withSkin){
    const samples=await page.evaluate(async data=>{
      const jpg=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
      const image=await createImageBitmap(new Blob([jpg],{type:'image/jpeg'}))
      const ctx=new OffscreenCanvas(image.width,image.height).getContext('2d')
      ctx.drawImage(image,0,0)
      const result=[image.width,image.height,...[896,1152].map(y=>{
        const [r,,b]=ctx.getImageData(1024,y,1,1).data
        return r-b
      })]
      image.close()
      return result
    },Buffer.from(files[face]).toString('base64'))
    assert.deepEqual(samples.slice(0,2),[2048,2048])
    assert(samples[2]>150&&samples[3]< -150,'JPEG should preserve the vertical orientation')
  }
  const prefix='Custom/Atom/Person/Morphs/female/Humanoit/PortraitHead.'
  const base=surface(.010)
  assert.notDeepEqual(readMorph(base,files[prefix+'vmi'],files[prefix+'vmb']),base.positions)
  async function installed(){
    return page.evaluate(async()=>{
      const paths=[]
      async function walk(dir,prefix){
        for await(const entry of dir.values()){
          if(entry.kind==='directory')await walk(entry,prefix+entry.name+'/')
          else if(entry.name!=='VaM.exe')paths.push(prefix+entry.name)
        }
      }
      await walk(await navigator.storage.getDirectory(),'')
      return paths.sort()
    })
  }
  await page.locator('[data-install]').click()
  await status.filter({hasText:'新写入 '+coreCount+' 份，复用 0 份'}).waitFor()
  assert.deepEqual(await installed(),Object.keys(files).filter(path=>path!==motionPath&&path!==reviewPath).sort())
  if(withSkin){
    await page.locator('[data-review-plugin] input').check()
    await page.locator('[data-install]').click()
    await status.filter({hasText:'新写入 1 份，复用 '+coreCount+' 份'}).waitFor()
    assert.deepEqual(await installed(),Object.keys(files).filter(path=>path!==motionPath).sort())
  }
  await page.locator('[data-plugin] input').check()
  await page.locator('[data-install]').click()
  await status.filter({hasText:'新写入 1 份，复用 '+(coreCount+Number(withSkin))+' 份'}).waitFor()
  assert.deepEqual(await installed(),Object.keys(files).sort())
  assert.deepEqual(errors,[])
  await page.close()
  console.log(withSkin?'2K face JPEG':'Morph only','· automatic fit, three views, character ZIP, local install and script opt-in passed')
}
try{
  await run(false)
  await run(true)
  await run('broken')
}finally{
  await browser.close()
}
