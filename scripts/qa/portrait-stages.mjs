// Exercise the built local editor with only synthetic photo and GLB data.
import assert from 'node:assert/strict'
import {access,mkdir,readdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {portraitRoutes} from '../portrait.mjs'
import {linearPng} from '../../src/platform/linear-png.js'
import {webServer} from '../../deploy/web.mjs'

function triangle(color,{texture=false,expressions=false,local=false,hair=false}={}){
  const positions=new Float32Array([-.05,-.04,0,.05,-.04,0,0,.07,.10])
  let bytes=Buffer.concat([Buffer.from(positions.buffer),Buffer.from([0,0,1,0,2,0,0,0])])
  const doc={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1,2]}],
    // The two lower vertices are on the z=0 cheek plane of this synthetic head.
    nodes:[{mesh:0,name:'Skin'},{name:'Eye.L',translation:[.031,0,0]},{name:'Eye.R',translation:[-.031,0,0]}],
    meshes:[{name:'Skin',primitives:[{attributes:{POSITION:0},indices:1,material:0}]}],
    materials:[{pbrMetallicRoughness:{baseColorFactor:color}}],
    buffers:[{byteLength:bytes.length}],bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:6}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-.05,-.04,0],max:[.05,.07,.10]},
      {bufferView:1,componentType:5123,count:3,type:'SCALAR'}]
  }
  if(hair){
    doc.nodes=[{mesh:0,name:'Hair.Crown',translation:[0,.055,.006]}]
    doc.scenes[0].nodes=[0]
    doc.meshes[0].name='Hair.Crown'
    doc.materials[0].name='Hair.Crown'
  }
  if(texture){
    const image=linearPng(Uint8Array.of(200,150,120),1,1,3)
    const uv=Buffer.from(Float32Array.of(0,1,1,1,.5,0).buffer)
    bytes=Buffer.concat([bytes,uv,image,Buffer.alloc((4-image.length%4)%4)])
    doc.buffers[0].byteLength=bytes.length
    doc.bufferViews.push({buffer:0,byteOffset:44,byteLength:24},{buffer:0,byteOffset:68,byteLength:image.length})
    doc.accessors.push({bufferView:2,componentType:5126,type:'VEC2',count:3})
    doc.meshes[0].primitives[0].attributes.TEXCOORD_0=2
    doc.images=[{bufferView:3,mimeType:'image/png'}]
    doc.textures=[{source:0}]
    doc.materials[0].pbrMetallicRoughness.baseColorTexture={index:0}
  }
  if(expressions){
    const mesh=doc.meshes[0]
    const names=local?['Smile','Ease','Focus','Side']:['Smile','Ease','Focus','LookLeft','LookRight']
    if(local){
      doc.nodes[0].name='Portrait'
      // Advertise an editable portrait with a truncated binding. The dialog
      // must refuse to fit it while keeping the local preview usable.
      doc.scenes[0].extras={portraitFit:{version:1,landmarksM:[]}}
      const mat=doc.materials[0]
      mat.extras={portraitOptics:'lip-scatter-cheek-specular-v1',regionCoefficients:{scatter:1.1,cheek:.6}}
      mat.extensions={
        KHR_materials_specular:{specularTexture:{index:0}},
        KHR_materials_clearcoat:{clearcoatFactor:1,clearcoatTexture:{index:0},clearcoatRoughnessFactor:.211}
      }
      doc.extensionsUsed=Object.keys(mat.extensions)
    }
    mesh.extras={targetNames:names}
    mesh.weights=local?[.42,.1,.6,0]:names.map(()=>0)
    mesh.primitives[0].targets=names.map(name=>{
      const shift=name==='LookLeft'?-.04:.04
      const delta=Buffer.from(Float32Array.of(0,0,0,0,0,0,shift,0,0).buffer)
      const bufferView=doc.bufferViews.length
      doc.bufferViews.push({buffer:0,byteOffset:bytes.length,byteLength:delta.length})
      bytes=Buffer.concat([bytes,delta])
      doc.accessors.push({bufferView,componentType:5126,count:3,type:'VEC3',
        min:[Math.min(0,shift),0,0],max:[Math.max(0,shift),0,0]})
      return {POSITION:doc.accessors.length-1}
    })
    doc.buffers[0].byteLength=bytes.length
  }
  const json=JSON.stringify(doc)
  const text=Buffer.from(json.padEnd(Math.ceil(json.length/4)*4))
  const words=(...values)=>Buffer.from(new Uint32Array(values).buffer)
  return Buffer.concat([words(0x46546c67,2,28+text.length+bytes.length,text.length,0x4e4f534a),
    text,words(bytes.length,0x004e4942),bytes])
}

const white=triangle([.8,.8,.8,1],{expressions:true})
const skin=triangle([.9,.3,.2,1],{texture:true,expressions:true})
const crown=triangle([.12,.05,.02,1],{hair:true})
let root
const calls=[],bunCalls=[]
const portrait=portraitRoutes(async dir=>{
  root=dir
  await mkdir(join(dir,'face'))
  await writeFile(join(dir,'face','annotate.html'),'<!doctype html><title>Synthetic</title>')
},undefined,async dir=>{
  calls.push('detail')
  await writeFile(join(dir,'portrait.glb'),skin)
  return {held_out:2,held_out_before_px:2,held_out_after_px:1}
},async dir=>{
  await writeFile(join(dir,'hair.glb'),crown)
  return {styles:5}
},async(dir,stage)=>{
  calls.push(stage)
  const folder=join(dir,'refine-v'+stage)
  await mkdir(folder)
  await writeFile(join(folder,'white.glb'),stage>=15?white:triangle([.8,.8,.8,1]))
  if(stage>=15)await writeFile(join(folder,'skin.glb'),skin)
  await writeFile(join(folder,'report.json'),JSON.stringify({
    stage,stages:[stage],photo_rotation:[[1,0,0],[0,1,0],[0,0,1]],
    transfer_marks_m:[[0,0,.036]]
  }))
},async(dir,stage,out)=>{
  bunCalls.push(stage)
  await writeFile(join(out,'hair.glb'),crown)
  await writeFile(join(out,'styled.glb'),stage==='refine-v8'?white:skin)
  await writeFile(join(out,'hair.json'),JSON.stringify({stage,version:1,warnings:[]}))
})
// By default mount the compiled dialog directly. This keeps the test usable
// without an installed character package and avoids a full body material bake.
const web=new URL('../../output/web/',import.meta.url)
await access(new URL('editor.html',web))
const assets=await readdir(new URL('assets/',web))
function asset(name,ext){
  const names=assets.filter(file=>file.startsWith(name+'-')&&file.endsWith(ext))
  assert.equal(names.length,1,'Run npm run build:web first ('+name+ext+')')
  return '/assets/'+names[0]
}
const dialogCSS=asset('portrait-dialog','.css'),dialogJS=asset('portrait-dialog','.js')
asset('portrait-preview','.js')
const editor=process.argv.includes('--editor')
const server=editor?await (await import('../start-editor.mjs')).localEditor({portrait}):webServer({portrait})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--enable-unsafe-swiftshader']})
  const page=await browser.newPage({viewport:{width:1440,height:980}})
  page.setDefaultTimeout(120000)
  const origin='http://127.0.0.1:'+server.address().port
  const requests=[],errors=[]
  console.log('Loaded browser for',editor?'full editor':'compiled dialog',dialogJS)
  page.on('console',m=>{
    if(m.type()==='error'&&/Shader Error|VALIDATE_STATUS/.test(m.text()))errors.push(m.text())
  })
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
  page.on('request',r=>{if(r.url().includes('/portrait/'))requests.push(r.url())})
  if(editor){
    await page.goto(origin+'/editor?preset=asian&motion=off',{waitUntil:'domcontentloaded',timeout:360000})
    await page.waitForFunction(()=>document.documentElement.dataset.ready==='true',null,{timeout:360000})
    await page.locator('.file-menu:visible,.brand:visible').first().click()
    await page.getByText('照片建模 · GNM',{exact:true}).click()
  }else{
    await page.route(origin+'/fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'}))
    await page.goto(origin+'/fixture')
    await page.addStyleTag({url:origin+dialogCSS})
    await page.evaluate(async url=>{
      const {portraitDialog}=await import(url)
      window.openPortrait=()=>portraitDialog({s:{engine:'epic'}},(title,{cls})=>{
        const dialog=document.createElement('dialog'),main=document.createElement('div')
        dialog.className=cls
        dialog.setAttribute('aria-label',title)
        dialog.append(main)
        document.body.append(dialog)
        dialog.showModal()
        dialog.addEventListener('close',()=>dialog.remove())
        return {dialog,main}
      })
      window.openPortrait()
    },origin+dialogJS)
  }
  console.log('Opening synthetic portrait job')
  const dialog=page.locator('.portrait-window')
  const text=label=>dialog.getByText(label,{exact:true})
  const transfer=page.locator('.vam-lab')
  const openTransfer=()=>text('VaM 1.x · G2F 拟合').click()
  async function closeTransfer(){
    await transfer.getByRole('button',{name:'关闭',exact:true}).click()
    await transfer.waitFor({state:'detached'})
  }
  await openTransfer()
  await transfer.getByLabel('G2F 基模 ZIP 或 DSF').setInputFiles({
    name:'Genesis8Female.dsf',mimeType:'application/octet-stream',buffer:Buffer.from('{}')
  })
  await transfer.getByRole('status').filter({hasText:'Genesis 8'}).waitFor()
  assert(await transfer.locator('[data-run]').isDisabled())
  await closeTransfer()
  assert.equal(requests.length,0)
  const data=await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1])
  await dialog.getByLabel('正面照').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')})
  await text('生成中性头模').click()
  const idle=()=>page.locator('.portrait-window:not([aria-busy]) .portrait-views canvas').waitFor()
  await text('一键精修至 V18').click()
  await idle()
  assert.deepEqual(calls,[18])
  assert(requests.some(url=>url.endsWith('/refine-v18/white.glb')))
  assert(!requests.some(url=>url.endsWith('/skin.glb')))
  await openTransfer()
  await transfer.locator('[data-file=source]').filter({hasText:'V18 白模'}).waitFor()
  assert(await transfer.getByLabel('在参考头模上标记').isVisible())
  const chooseHead=buffer=>transfer.getByLabel('参考头模 GLB').setInputFiles({
    name:'example.glb',mimeType:'model/gltf-binary',buffer
  })
  const pins=transfer.locator('[data-count=source]')
  await chooseHead(white)
  await transfer.getByRole('status').filter({hasText:'相同的头模'}).waitFor()
  assert.match(await pins.textContent(),/1\/13/)
  assert(await transfer.locator('[data-skin]').isChecked())
  assert(await transfer.locator('[data-skin-options]').isVisible())
  await chooseHead(skin)
  await transfer.locator('[name=base]:enabled').waitFor()
  assert.match(await pins.textContent(),/1\/13/)
  await chooseHead(triangle([.6,.7,.8,1]))
  await transfer.locator('[data-restore]').waitFor()
  assert.match(await pins.textContent(),/0\/13/)
  await transfer.locator('[data-restore]').click()
  await transfer.locator('[data-file=source]').filter({hasText:'V18 白模'}).waitFor()
  assert.match(await pins.textContent(),/1\/13/)
  await closeTransfer()
  console.log('G2F local validation and handoff from V18 passed')
  for(const label of ['标准正脸','45°','侧脸','原照角度'])await text(label).click()
  const smile=dialog.getByRole('slider',{name:'微笑'})
  const gaze=dialog.getByRole('slider',{name:'左右视线'})
  assert.equal(await smile.inputValue(),'0')
  await smile.press('End')
  await gaze.press('Home')
  assert.equal(await gaze.inputValue(),'-100')
  await gaze.press('End')
  const canvas=dialog.locator('.portrait-views canvas')
  assert.deepEqual(bunCalls,[])
  await text('45°').click()
  const original=await canvas.screenshot()
  await text('按原照生成盘发').click()
  await idle()
  assert.deepEqual(bunCalls,['refine-v18'])
  assert(await text('隐藏盘发').isVisible())
  assert(await canvas.evaluate(el=>!!el.style.backgroundColor))
  assert(!(await canvas.screenshot()).equals(original))
  await text('隐藏盘发').click()
  await idle()
  assert(!await canvas.evaluate(el=>!!el.style.backgroundColor))
  assert((await canvas.screenshot()).equals(original))
  await text('显示盘发').click()
  await text('肤色').click()
  await idle()
  assert.equal(await smile.inputValue(),'100')
  assert.equal(await gaze.inputValue(),'100')
  const withHair=await canvas.screenshot()
  await text('隐藏盘发').click()
  await idle()
  assert(!(await canvas.screenshot()).equals(withHair))
  await text('显示盘发').click()
  await idle()
  assert((await canvas.screenshot()).equals(withHair))
  assert.equal(requests.filter(url=>url.endsWith('/static-hair/refine-v18/hair.glb')).length,1)
  async function download(label,file){
    const [result]=await Promise.all([page.waitForEvent('download'),text(label).click()])
    assert.equal(result.suggestedFilename(),file)
    return readFile(await result.path())
  }
  assert.deepEqual(await download('下载单独盘发','V18-hair.glb'),crown)
  assert.deepEqual(await download('下载带发肤色头模','V18-styled.glb'),skin)
  assert.equal(JSON.parse(await download('发型报告','V18-hair.json')).stage,'refine-v18')
  await text('原照角度').click()
  const posed=await canvas.screenshot()
  await text('查看中性').click()
  const neutral=await canvas.screenshot()
  assert(!neutral.equals(posed))
  await text('恢复预览').click()
  assert((await canvas.screenshot()).equals(posed))
  await text('重置表情').click()
  assert.equal(await smile.inputValue(),'0')
  assert((await canvas.screenshot()).equals(neutral))
  assert(requests.some(url=>url.endsWith('/refine-v18/skin.glb')))
  assert.equal(await dialog.locator('button[aria-pressed=true]').innerText(),'肤色')
  assert.equal(await text('精修报告').getAttribute('download'),'V18-report.json')
  // The active stage can be sent straight to the non-destructive editor.
  const panel=dialog.locator('.portrait-retouch')
  await text('面部精修').click()
  await panel.locator('#model canvas').waitFor({timeout:15000})
  assert.equal(await panel.locator('#white').getAttribute('aria-pressed'),'true')
  assert.equal(await panel.locator('#name').textContent(),'V18-skin')
  assert.equal(await panel.locator('#reference').isVisible(),true)
  assert.equal(await panel.locator('#angles button').count(),8)
  const slider=panel.locator('#v-cheek')
  await slider.press('ArrowRight')
  assert.equal(await slider.inputValue(),'0.01')
  await slider.press('Control+z')
  assert.equal(await slider.inputValue(),'0')
  await panel.locator('#close').click()
  await panel.waitFor({state:'detached'})
  const choose=dialog.getByLabel('精修目标版本')
  assert.equal(await choose.locator('option').count(),11)
  await choose.selectOption('refine-v8')
  await text('一键精修至 V8').click()
  await idle()
  assert.equal(await text('下载肤色 GLB').count(),0)
  assert.equal(await dialog.getByRole('slider').count(),0)
  assert.equal(await text('下载白模 GLB').getAttribute('download'),'V8-white.glb')
  assert.equal(await text('下载单独盘发').count(),0)
  await text('按原照生成盘发').click()
  await idle()
  assert.deepEqual(await download('下载带发白模','V8-styled.glb'),white)
  await text('五官拟合与照片贴图').click()
  await text('打开发型库').waitFor()
  await text('侧脸').click()
  await text('按原照生成盘发').click()
  await idle()
  assert.deepEqual(bunCalls,['refine-v18','refine-v8','detail'])
  const profile=await canvas.screenshot()
  await text('打开发型库').click()
  await idle()
  assert(await text('显示盘发').isVisible())
  assert(await dialog.locator('.groom-panel').isVisible())
  await text('显示盘发').click()
  await idle()
  assert(await text('显示发型').isVisible())
  assert(await dialog.locator('.groom-panel').isHidden())
  assert((await canvas.screenshot()).equals(profile))
  console.log('Independent photo bun, staged downloads, skin, pose and preset library switching passed')
  await choose.selectOption('refine-v18')
  await text('一键精修至 V18').click()
  await idle()
  assert.deepEqual(calls,[18,8,'detail'])
  assert.equal(await dialog.locator('button[aria-pressed=true]').innerText(),'白模')
  assert.equal(await dialog.locator('canvas').count(),1)
  const removed=page.waitForResponse(r=>r.url().endsWith('/delete'))
  await page.keyboard.press('Escape')
  assert.equal((await removed).status(),200)
  await assert.rejects(access(root),{code:'ENOENT'})
  if(!editor){
    await page.evaluate(()=>window.openPortrait())
    await dialog.getByLabel('正面照').setInputFiles({name:'shortcut.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')})
    await text('照片 → VaM 1.x 角色包').click()
    await transfer.locator('[data-file=source]').filter({hasText:'V18 白模'}).waitFor()
    assert(await transfer.locator('[data-auto]').isChecked())
    assert(await transfer.locator('[data-skin-options]').isVisible())
    assert(await transfer.locator('[data-run]').isDisabled())
    assert.deepEqual(calls,[18,8,'detail',18])
    await closeTransfer()
    const cleanup=page.waitForResponse(r=>r.url().endsWith('/delete'))
    await page.keyboard.press('Escape')
    assert.equal((await cleanup).status(),200)
    await assert.rejects(access(root),{code:'ENOENT'})
    console.log('Photo to VaM shortcut handed V18 to the automatic fit and cleaned up')
    const count=requests.length
    await page.evaluate(()=>window.openPortrait())
    const upload=dialog.getByLabel('本地人像 GLB')
    const local={name:'head.glb',mimeType:'model/gltf-binary',
      buffer:triangle([1,1,1,1],{texture:true,expressions:true,local:true})}
    await upload.setInputFiles(local)
    await idle()
    const light=dialog.getByLabel('灯光和材质')
    const fit=text('拟合当前模型到角色')
    assert(await fit.isVisible())
    const sync=dialog.getByLabel('同步预览表情')
    assert(!await sync.isChecked())
    await text('同步预览表情').click()
    assert(await sync.isChecked())
    await fit.click()
    await idle()
    assert.match(await dialog.locator('[role=status]').textContent(),/中性脸定位点/)
    assert.equal(await smile.inputValue(),'42')
    const focus=dialog.getByRole('slider',{name:'视线上抬'})
    const side=dialog.getByRole('slider',{name:'侧视',exact:true})
    assert.equal(await focus.inputValue(),'60')
    await side.press('End')
    assert.equal(await focus.inputValue(),'0')
    const lit=await canvas.screenshot()
    await light.selectOption('soft-right')
    assert(!(await canvas.screenshot()).equals(lit))
    assert.equal(await smile.inputValue(),'42')
    await light.selectOption('base')
    assert(!(await canvas.screenshot()).equals(lit))
    await light.selectOption('studio')
    await light.selectOption('clay')
    assert(!(await canvas.screenshot()).equals(lit))
    assert.equal(await side.inputValue(),'100')
    await light.selectOption('soft')
    assert((await canvas.screenshot()).equals(lit))
    await upload.setInputFiles({...local,buffer:white})
    await idle()
    assert.equal(await dialog.locator('canvas').count(),1)
    assert.equal(await fit.count(),0)
    assert.equal(await smile.inputValue(),'0')
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'detached'})
    assert.equal(requests.length,count)
    console.log('Offline GLB, lighting, authored expression and model replacement passed')
  }
  assert.deepEqual(errors,[])
  console.log('Portrait stage selection, white-first preview, cameras, skin swap, retouch handoff, classic workflow and cleanup passed')
}finally{
  await browser?.close()
  server.close()
}
