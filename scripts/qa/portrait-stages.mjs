// Exercise the built local editor with only synthetic photo and GLB data.
import assert from 'node:assert/strict'
import {access,mkdir,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {portraitRoutes} from '../portrait.mjs'
import {webServer} from '../../deploy/web.mjs'

function triangle(color){
  const positions=new Float32Array([-.05,-.04,0,.05,-.04,0,0,.07,0])
  const bytes=Buffer.from(positions.buffer)
  const json=JSON.stringify({
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],
    materials:[{pbrMetallicRoughness:{baseColorFactor:color}}],
    buffers:[{byteLength:bytes.length}],bufferViews:[{buffer:0,byteLength:bytes.length}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-.05,-.04,0],max:[.05,.07,0]}]
  })
  const text=Buffer.from(json.padEnd(Math.ceil(json.length/4)*4))
  const words=(...values)=>Buffer.from(new Uint32Array(values).buffer)
  return Buffer.concat([words(0x46546c67,2,28+text.length+bytes.length,text.length,0x4e4f534a),
    text,words(bytes.length,0x004e4942),bytes])
}

const white=triangle([.8,.8,.8,1]),skin=triangle([.9,.3,.2,1])
let root
const calls=[]
const portrait=portraitRoutes(async dir=>{
  root=dir
  await mkdir(join(dir,'face'))
  await writeFile(join(dir,'face','annotate.html'),'<!doctype html><title>Synthetic</title>')
},undefined,async dir=>{
  calls.push('detail')
  await writeFile(join(dir,'portrait.glb'),skin)
  return {held_out:2,held_out_before_px:2,held_out_after_px:1}
},undefined,async(dir,stage)=>{
  calls.push(stage)
  const folder=join(dir,'refine-v'+stage)
  await mkdir(folder)
  await writeFile(join(folder,'white.glb'),white)
  if(stage>=15)await writeFile(join(folder,'skin.glb'),skin)
  await writeFile(join(folder,'report.json'),JSON.stringify({
    stage,stages:[stage],photo_rotation:[[1,0,0],[0,1,0],[0,0,1]]
  }))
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
      portraitDialog({s:{engine:'epic'}},(title,{cls})=>{
        const dialog=document.createElement('dialog'),main=document.createElement('div')
        dialog.className=cls
        dialog.setAttribute('aria-label',title)
        dialog.append(main)
        document.body.append(dialog)
        dialog.showModal()
        return {dialog,main}
      })
    },origin+dialogJS)
  }
  console.log('Opening synthetic portrait job')
  const dialog=page.locator('.portrait-window')
  const text=label=>dialog.getByText(label,{exact:true})
  const data=await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1])
  await dialog.getByLabel('正面照').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')})
  await text('生成中性头模').click()
  const idle=()=>page.locator('.portrait-window:not([aria-busy]) .portrait-views canvas').waitFor()
  await text('一键精修至 V18').click()
  await idle()
  assert.deepEqual(calls,[18])
  assert(requests.some(url=>url.endsWith('/refine-v18/white.glb')))
  assert(!requests.some(url=>url.endsWith('/skin.glb')))
  for(const label of ['标准正脸','45°','侧脸','原照角度'])await text(label).click()
  await text('肤色').click()
  await idle()
  assert(requests.some(url=>url.endsWith('/refine-v18/skin.glb')))
  assert.equal(await dialog.locator('button[aria-pressed=true]').innerText(),'肤色')
  assert.equal(await text('精修报告').getAttribute('download'),'V18-report.json')
  const choose=dialog.getByLabel('精修目标版本')
  assert.equal(await choose.locator('option').count(),11)
  await choose.selectOption('refine-v8')
  await text('一键精修至 V8').click()
  await idle()
  assert.equal(await text('下载肤色 GLB').count(),0)
  assert.equal(await text('下载白模 GLB').getAttribute('download'),'V8-white.glb')
  await text('五官拟合与照片贴图').click()
  await text('打开发型库').waitFor()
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
  assert.deepEqual(errors,[])
  console.log('Portrait stage selection, white-first preview, cameras, skin swap, classic workflow and cleanup passed')
}finally{
  await browser?.close()
  server.close()
}
