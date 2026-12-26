import assert from 'node:assert/strict'
import test from 'node:test'
import {installFiles} from '../../src/portrait-transfer/install.js'

const prefix='Custom/Atom/Person/Morphs/female/Humanoit/'
const pair=prefix+'示例 1'
const vmi=pair+'.vmi', vmb=pair+'.vmb'
const texture='Custom/Atom/Person/Textures/Humanoit/示例 1_FaceD.jpg'
const neck='Custom/Atom/Person/Textures/Humanoit/示例 1_Neck.png'
const preset='Custom/Atom/Person/Appearance/Preset_示例 1.vap'
const scene='Saves/scene/Humanoit/示例 1.json'
const plugin='Custom/Scripts/Humanoit/PortraitMotion.cs'
const bytes=(...items)=>new Uint8Array(items)
const files={[scene]:bytes(1),[preset]:bytes(2),[plugin]:bytes(3),
  [vmi]:bytes(4),[vmb]:bytes(5,6),[texture]:bytes(7)}
const order=[vmb,vmi,texture,preset,scene,plugin]

// Model the file picker on a temporary, synthetic VaM directory. Streams
// stage writes separately and publish their bytes only when closed.
function fixture(hooks={}){
  const dirs=new Set(['Custom','Saves'])
  const disk=new Map([['VaM.exe',bytes(1)]])
  const opened=[],aborted=[]
  function put(path,data){
    const parts=path.split('/')
    parts.pop()
    while(parts.length){dirs.add(parts.join('/'));parts.pop()}
    disk.set(path,data)
  }
  function dir(prefix){
    return {kind:'directory',
      async getDirectoryHandle(name,{create}={}){
        const path=prefix+name
        if(disk.has(path))throw new DOMException('file','TypeMismatchError')
        if(create)dirs.add(path)
        if(!dirs.has(path))throw new DOMException('missing','NotFoundError')
        return dir(path+'/')
      },
      async getFileHandle(name,{create}={}){
        const path=prefix+name
        if(dirs.has(path))throw new DOMException('folder','TypeMismatchError')
        if(create&&!disk.has(path))disk.set(path,bytes())
        if(!disk.has(path))throw new DOMException('missing','NotFoundError')
        return {
          async getFile(){return new Blob([disk.get(path)])},
          async createWritable({mode}){
            assert.equal(mode,'exclusive')
            opened.push(path)
            let staged
            return {
              async write(data){hooks.write?.(path,disk);staged=data.slice()},
              async close(){disk.set(path,staged);hooks.close?.(path,disk)},
              async abort(){aborted.push(path)}
            }
          }
        }
      }
    }
  }
  const root=dir('')
  root.queryPermission=async options=>options.mode==='readwrite'?'granted':'denied'
  return {root,dirs,disk,opened,aborted,put}
}

test('preflight checks VaM root, permissions and type without creating any files',async()=>{
  for(const disturb of [
    f=>f.disk.delete('VaM.exe'), f=>f.disk.set('VaM.exe',bytes()),
    f=>f.dirs.delete('Custom'), f=>f.dirs.delete('Saves'),
    f=>f.root.queryPermission=async()=>'denied'
  ]){
    const f=fixture()
    disturb(f)
    const previous=structuredClone([f.disk,f.dirs])
    await assert.rejects(installFiles(f.root,files),/未写入文件/)
    assert.deepEqual([f.disk,f.dirs],previous)
  }
})

test('reject unrecognised targets, directory traversal, device aliases, duplicate paths, empty contents',async()=>{
  const f=fixture()
  for(const path of ['VaM.exe','Custom/Settings/settings.json',prefix+'../test.vmi',prefix+'C:foo.vmi',
    prefix+'impersonator\\name.vmi',prefix+'con.vmi',prefix+'A .vmi',prefix+'LPT².vmi',
    prefix+'file.vmi:payload',prefix+'file.vmi\0',prefix+'test.vmi.bak','Custom/Scripts/Humanoit/Other.cs',
    texture.replace('Humanoit/','Humanoit/../'),texture+'.exe',neck+'.exe',
    neck.replace('_Neck','_Other'),neck.replace('示例 1','../escape')]){
    await assert.rejects(installFiles(f.root,{...files,[path]:bytes(1)}),/不安全/)
  }
  for(const invalid of [{},null,{[vmi]:bytes()},{[vmi]:'bad'},
    {[prefix+'Name.vmi']:bytes(1),[prefix+'name.vmi']:bytes(1)}]){
    await assert.rejects(installFiles(f.root,invalid))
  }
  assert.equal(f.disk.size,1)
  assert.equal(f.dirs.size,2)
})

test('install dependencies first, verify and reuse only exact bytes on repeat',async()=>{
  const f=fixture()
  const input=structuredClone(files)
  const started=installFiles(f.root,input)
  input[vmb][0]=42
  assert.deepEqual(await started,{written:order,reused:[]})
  for(const name of order)assert.deepEqual(f.disk.get(name),files[name])
  assert.deepEqual(await installFiles(f.root,files),{written:[],reused:order})
  assert.deepEqual(f.opened,order)
  assert.deepEqual(f.aborted,[])
})

test('late conflicts stop the entire batch before any earlier file is created',async()=>{
  for(const other of [bytes(0),bytes(),null]){
    const f=fixture()
    if(other)f.put(plugin,other)
    else f.put('Custom/Scripts',bytes(1))
    const previous=structuredClone([f.disk,f.dirs])
    await assert.rejects(installFiles(f.root,files),error=>
      error.written.length===0&&error.pending===null&&error.message.includes(plugin))
    assert.deepEqual([f.disk,f.dirs],previous)
  }
})

test('an existing face texture with different content blocks preset and scene installation',async()=>{
  const f=fixture()
  f.put(texture,bytes(99))
  await assert.rejects(installFiles(f.root,files),e=>e.written.length===0&&e.message.includes(texture))
  assert.deepEqual(f.opened,[])
  assert.deepEqual(f.disk.get(texture),bytes(99))
})

test('an optional neck decal installs before appearance references and never overwrites conflicts',async()=>{
  const f=fixture()
  const input={...files,[neck]:bytes(8,9)}
  const expected=[vmb,vmi,texture,neck,preset,scene,plugin]
  assert.deepEqual(await installFiles(f.root,input),{written:expected,reused:[]})
  assert.deepEqual(await installFiles(f.root,input),{written:[],reused:expected})
  assert.deepEqual(f.disk.get(neck),input[neck])
  const other=fixture()
  other.put(neck,bytes(99))
  await assert.rejects(installFiles(other.root,input),e=>e.written.length===0&&e.message.includes(neck))
  assert.deepEqual(other.opened,[])
  assert.deepEqual(other.disk.get(neck),bytes(99))
})

test('concurrent edits and failed writes abort the staged bytes without deleting existing files',async()=>{
  for(const failure of ['race','quota','later']){
    const f=fixture({write(path,disk){
      if(failure==='later'&&path===vmb)disk.set(vmi,bytes(88))
      if(path!==vmi)return
      if(failure==='quota')throw new DOMException('full','QuotaExceededError')
      disk.set(vmi,bytes(77))
    }})
    await assert.rejects(installFiles(f.root,files),error=>{
      assert.deepEqual(error.written,[vmb])
      assert.equal(error.pending,failure==='later'?null:vmi)
      assert.ok(error.message.includes(vmi))
      return true
    })
    assert.deepEqual(f.aborted,failure==='later'?[]:[vmi])
    assert.deepEqual(f.disk.get(vmi),failure==='later'?bytes(88):failure==='race'?bytes(77):bytes())
    assert.deepEqual(f.disk.get(vmb),files[vmb])
    assert(!f.disk.has(preset))
  }
})

test('readback detects corrupt content despite a successful close',async()=>{
  const f=fixture({close(path,disk){if(path===vmi)disk.set(path,bytes(0))}})
  f.put(vmb,files[vmb])
  await assert.rejects(installFiles(f.root,files),e=>
    e.message.includes('回读')&&e.pending===vmi&&e.reused[0]===vmb&&e.written.length===0)
  assert.deepEqual(f.opened,[vmi])
  assert.deepEqual(f.disk.get(vmi),bytes(0))
})
