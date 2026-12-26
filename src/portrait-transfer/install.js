// Only accept the loose files created by the portrait exporter. No archive
// extraction, persistent permission, executable launch or settings changes.
const destinations=[
  ['Custom/Atom/Person/Morphs/female/Humanoit/', '.vmb'],
  ['Custom/Atom/Person/Morphs/female/Humanoit/', '.vmi'],
  ['Custom/Atom/Person/Textures/Humanoit/', '.jpg'],
  ['Custom/Atom/Person/Textures/Humanoit/', '_Neck.png'],
  ['Custom/Atom/Person/Appearance/Preset_', '.vap'],
  ['Saves/scene/Humanoit/', '.json']
]

function plan(files){
  const entries=Object.entries(files??{})
  if(!entries.length)throw Error('没有可安装的 VaM 文件。')
  const seen=new Set()
  return entries.map(([path,data])=>{
    const order=['Custom/Scripts/Humanoit/PortraitMotion.cs','Custom/Scripts/Humanoit/PortraitReview.cs'].includes(path)?destinations.length:
      destinations.findIndex(([prefix,suffix])=>{
        if(!path.startsWith(prefix)||!path.endsWith(suffix))return false
        const stem=path.slice(prefix.length,-suffix.length)
        return /^[\p{L}\p{N}_-][\p{L}\p{N}_ -]*$/u.test(stem)&&stem===stem.trim()&&
          !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i.test(stem)
      })
    const key=path.normalize('NFC').toUpperCase()
    if(order<0||seen.has(key))throw Error('安装包包含不安全或同名的路径。')
    seen.add(key)
    if(!(data instanceof Uint8Array)||!data.length)throw Error('安装文件缺少有效内容。')
    const dirs=path.split('/'),name=dirs.pop()
    return {path,dirs,name,order,bytes:new Uint8Array(data)}
  }).sort((a,b)=>a.order-b.order)
}

async function checkRoot(root){
  const hint='请选择含 VaM.exe、Custom 和 Saves 的 VaM 根目录。'
  if(root?.kind!=='directory')throw Error(hint)
  if(root.queryPermission&&await root.queryPermission({mode:'readwrite'})!=='granted')
    throw Error('没有所选目录的读写权限。')
  try{
    const exe=await root.getFileHandle('VaM.exe')
    if(!(await exe.getFile()).size)throw Error(hint)
    await root.getDirectoryHandle('Custom')
    await root.getDirectoryHandle('Saves')
  }catch(error){
    if(['NotFoundError','TypeMismatchError'].includes(error.name))throw Error(hint)
    throw error
  }
}

async function directory(root,dirs,create){
  let dir=root
  for(const name of dirs)dir=await dir.getDirectoryHandle(name,{create})
  return dir
}

async function find(root,item){
  try{
    const parent=await directory(root,item.dirs,false)
    return await parent.getFileHandle(item.name)
  }catch(error){
    if(error.name!=='NotFoundError')throw error
    return null
  }
}

async function matches(handle,bytes){
  const file=await handle.getFile()
  if(file.size!==bytes.length)return false
  const saved=new Uint8Array(await file.arrayBuffer())
  return saved.length===bytes.length&&saved.every((b,i)=>b===bytes[i])
}

async function writeNew(file,bytes){
  // File System Access has no atomic create-if-absent. Check the destination
  // again while the bytes are staged and never truncate an existing file.
  const stream=await file.createWritable({mode:'exclusive'})
  try{
    await stream.write(bytes)
    if((await file.getFile()).size!==0)throw Error('写入期间目标发生变化，已停止。')
    await stream.close()
  }catch(error){
    await stream.abort().catch(()=>{})
    throw error
  }
}

// The caller obtains root from showDirectoryPicker({mode:'readwrite'}) in
// direct response to a user gesture. Validate every entry before creating
// even a directory. Keep completed files on failure and allow an exact retry.
export async function installFiles(root,files){
  const written=[],reused=[]
  let path='',pending=null
  try{
    const items=plan(files)
    await checkRoot(root)
    for(const item of items){
      path=item.path
      const existing=await find(root,item)
      if(existing&&!await matches(existing,item.bytes))throw Error('已存在不同内容的同名文件，未覆盖。')
    }
    for(const item of items){
      path=item.path
      const parent=await directory(root,item.dirs,true)
      const existing=await find(root,item)
      if(existing){
        if(!await matches(existing,item.bytes))throw Error('同名文件内容发生变化，未覆盖。')
        reused.push(path)
        continue
      }
      const file=await parent.getFileHandle(item.name,{create:true})
      pending=path
      if((await file.getFile()).size!==0)throw Error('目标已由其他程序写入，未覆盖。')
      await writeNew(file,item.bytes)
      const saved=await find(root,item)
      if(!saved||!await matches(saved,item.bytes))throw Error('写入后回读校验失败。')
      written.push(path)
      pending=null
    }
    return {written,reused}
  }catch(cause){
    const reason={
      NotAllowedError:'无法访问所选目录或浏览器禁止写入此文件。',
      TypeMismatchError:'同名目录或文件冲突。',
      QuotaExceededError:'存储空间不足。',
      NoModificationAllowedError:'文件被占用或不可写。'
    }[cause.name]||cause.message
    const state=pending||written.length?'已写入并验证 '+written.length+' 个文件。':'未写入文件。'
    const note=pending?'当前文件可能不完整。':''
    throw Object.assign(Error(reason+state+note+(path?' 路径 '+path:''),{cause}),{written,reused,pending})
  }
}
