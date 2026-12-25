// Run after build:web with the verified local character package.
// Substitute synthetic geometry only for neural prediction. Use real Blender,
// AHMR refinement, browser clicks, local HTTP handlers and head import.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {access,readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {promisify} from 'node:util'
import {chromium} from 'playwright-core'
import {localEditor} from '../start-editor.mjs'
import {portraitRoutes} from '../portrait.mjs'

const fixture=`
import sys
from pathlib import Path
from ahmr import demo, assets
from ahmr.__main__ import prepare, blender_path, invoke, snapshot
root = Path(sys.argv[1])
base, truth, ids = demo.generate(root/'generated')
# Demo coordinates span 2.1 units. Give the head a physical height of 21 cm.
for obj in (root/'generated').glob('*.obj'):
    lines = obj.read_text().splitlines()
    obj.write_text('\\n'.join('v ' + ' '.join(str(float(x)/10) for x in line.split()[1:])
                             if line.startswith('v ') else line for line in lines)+'\\n')
blender = blender_path(None)
target = root/'target'
target.mkdir()
invoke(blender,'prepare',root/'generated/truth.obj',target)
job = root/'face'
prepare(blender,root/'generated/input.obj',target/'preview.png',job)
assets.dump(root/'pairs.json',demo.pairs(snapshot(job)['front'],base/10,truth/10,ids))
`
let dir
const portrait=portraitRoutes(async path=>{
  dir=path
  await promisify(execFile)(resolve('../.human-env/ahmr/bin/python'),['-B','-c',fixture,path],{cwd:resolve('../HumanReconstruct')})
})
const server=await localEditor({portrait})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',args:['--enable-unsafe-swiftshader']})
  const page=await browser.newPage({viewport:{width:1440,height:980}})
  page.setDefaultTimeout(90000)
  const origin='http://127.0.0.1:'+server.address().port
  await page.goto(origin+'/editor?preset=asian&motion=off',{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>document.documentElement.dataset.ready==='true')
  await page.locator('.file-menu:visible,.brand:visible').first().click()
  const text=name=>page.getByText(name,{exact:true})
  await text('照片建模 · GNM').click()
  await page.getByLabel('正面照',{exact:true}).setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from('synthetic')})
  await text('生成中性头模').click()
  const frame=page.frameLocator('iframe[title="HumanReconstruct 精修"]')
  await frame.locator('#save').waitFor()
  const points=JSON.parse(await readFile(join(dir,'pairs.json')))
  for(const pair of Object.values(points)){
    for(const [i,[x,y]] of pair.entries()){
      await frame.locator('#pick img').nth(i).evaluate((el,[x,y])=>{
        const r=el.getBoundingClientRect()
        el.dispatchEvent(new PointerEvent('click',{bubbles:true,clientX:r.x+x*r.width/640,clientY:r.y+y*r.height/640}))
      },[x,y])
    }
  }
  await frame.locator('#save').click()
  await text('下载精修头模').waitFor()
  await text('拟合到当前角色').click()
  const panel=page.locator('.custom-window')
  await panel.getByText('refined.glb',{exact:true}).waitFor()
  await panel.locator('.scan-nav button[data-id="Points"]:enabled').waitFor({timeout:15000})
  assert.match(await panel.innerText(),/43,776/)
  await page.keyboard.press('Escape')
  const removed=page.waitForResponse(r=>r.url().endsWith('/delete'))
  await page.keyboard.press('Escape')
  assert.equal((await removed).status(),200)
  await assert.rejects(access(dir),{code:'ENOENT'})
  console.log('Synthetic refinement, head scan import and cleanup passed')
}finally{
  await browser?.close()
  server.close()
}
