// Test export recovery without loading a user portrait, archive, or editor.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'})
const files=new Map()
for(const name of ['save.js','recovery.js']){
  files.set('/'+name,await readFile(new URL('../../src/portrait-transfer/'+name,import.meta.url),'utf8'))
}
const fixture=`<!doctype html><meta charset="utf-8"><aside hidden></aside><script type="module">
  import {recovery} from './recovery.js'
  const backup=recovery(document.querySelector('aside'),'synthetic')
  window.store=()=>{
    const board=document.createElement('canvas')
    board.width=1920; board.height=2106
    const context=board.getContext('2d')
    context.fillStyle='teal'
    context.fillRect(0,0,1920,2106)
    return backup.remember({name:'Synthetic',report:{views:[0,45,90]}},board,Uint8Array.of(80,75,3,4),Uint8Array.of(80,75,3,4,5))
  }
</script>`
try{
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('https://fixture.test/**',route=>{
    const path=new URL(route.request().url()).pathname
    if(path==='/')return route.fulfill({contentType:'text/html',body:fixture})
    if(files.has(path))return route.fulfill({contentType:'text/javascript',body:files.get(path)})
    return route.abort()
  })
  await page.goto('https://fixture.test/')
  await page.evaluate(()=>window.store())
  await page.reload()
  const el=name=>page.locator('[data-'+name+']')
  await el('actions').waitFor()
  assert.match(await el('note').textContent(),/Synthetic/)
  for(const [id,suffix] of [['png','views.png'],['metrics','metrics.json'],['zip','Morph.zip'],['character-zip','VaM.zip']]){
    const pending=page.waitForEvent('download')
    await el(id).click()
    const download=await pending
    assert.equal(download.suggestedFilename(),'Synthetic-'+suffix)
    const data=await readFile(await download.path())
    if(id==='png'){
      assert.equal(data.readUInt32BE(16),1920)
      assert.equal(data.readUInt32BE(20),2106)
      assert.equal(await el('image').evaluate(async img=>{await img.decode();return img.naturalWidth}),1920)
    }else if(id==='metrics'){
      assert.deepEqual(JSON.parse(data).views,[0,45,90])
      assert.equal(await el('json').inputValue(),data.toString())
    }else assert.deepEqual([...data],id==='character-zip'?[80,75,3,4,5]:[80,75,3,4])
  }
  await el('forget').click()
  await page.reload()
  await page.waitForFunction(()=>!!window.store)
  assert(await el('actions').isHidden())
  await page.evaluate(()=>{
    Object.defineProperty(window,'sessionStorage',{get(){throw new DOMException('Blocked','SecurityError')}})
    return window.store()
  })
  assert.match(await el('note').textContent(),/未能暂存/)
  assert.deepEqual(errors,[])
  console.log('Same-tab PNG, JSON and ZIP recovery, deletion and blocked storage passed')
}finally{
  await browser.close()
}
