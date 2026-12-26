import {zipSync,unzipSync} from 'fflate'
import {buildPackage,checkNeckPNG} from './package.js'
import {motionPath,motionSource} from './person-motion.js'
import {reviewPath,reviewSource} from './portrait-review.js'
import {installFiles} from './install.js'

// Only package a fit that has been decoded against the same mesh. Never
// install files obtained from a downloaded ZIP, a session cache or a preset.
export function characterFiles(result){
  const {name,vmi,vmb,report}=result
  if(!(vmb instanceof Uint8Array)||vmb.length<20||!Number.isFinite(report?.maxAxisRoundtripMm)||
    report.maxAxisRoundtripMm>1e-5||report.morphDeltas!==(vmb.length-4)/16)
    throw Error('Morph 回读记录不匹配。')
  // An intentional Morph-only export is valid. A failed or missing requested
  // bake must never silently become a stock-skin character.
  if(report.skinError!=null||((report.skin||report.skinRequested)&&!result.skin?.face))
    throw Error('面部贴图未通过回读，已停止角色打包。')
  const files=buildPackage({name,vmi,vmb,skin:result.skin})
  const optional=new TextEncoder().encode(motionSource)
  const all={...files,[motionPath]:optional}
  if(result.skin)all[reviewPath]=new TextEncoder().encode(reviewSource)
  const zip=zipSync(all)
  // Verify the final archive, including preset and optional motion script.
  const decoded=unzipSync(zip)
  if(Object.keys(all).length!==Object.keys(decoded).length||Object.entries(all).some(([path,data])=>
    decoded[path]?.length!==data.length||!data.every((v,i)=>v===decoded[path][i])))
    throw Error('角色包校验失败。')
  if(result.skin)checkSkinReferences(decoded,name,result.skin.face,result.skin.decal??null)
  return {files,all,zip}
}

export function checkSkinReferences(files,name,face,decal){
  const json=path=>JSON.parse(new TextDecoder().decode(files[path]))
  const preset=json('Custom/Atom/Person/Appearance/Preset_'+name+'.vap')
  const scene=json('Saves/scene/Humanoit/'+name+'.json')
  const people=scene.atoms.filter(atom=>atom.type==='Person')
  if(people.length!==1)throw Error('测试场景的人物数量不符。')
  const path='Custom/Atom/Person/Textures/Humanoit/'+name+'_FaceD.jpg'
  if(!files[path]||files[path].length!==face.length||!face.every((v,i)=>v===files[path][i]))
    throw Error('角色包中的贴图与回读结果不符。')
  const neck='Custom/Atom/Person/Textures/Humanoit/'+name+'_Neck.png'
  // Callers inspecting a saved ZIP may only have the source face JPEG.
  if(decal===undefined)decal=files[neck]
  if(decal!=null){
    if(!files[neck]||files[neck].length!==decal.length||!decal.every((v,i)=>v===files[neck][i]))
      throw Error('角色包中的头颈贴图与回读结果不符。')
    checkNeckPNG(files[neck])
  }else if(files[neck])throw Error('角色包中含有未请求的头颈贴图。')
  for(const {storables} of [preset,people[0]]){
    const textures=storables.filter(s=>s.id==='textures')
    const geometry=storables.filter(s=>s.id==='geometry')
    const morph=geometry[0]?.morphs?.[0]
    if(textures.length!==1||textures[0].faceDiffuseUrl!==path||
      textures[0].torsoDecalUrl!==(decal!=null?neck:undefined)||'torsoDiffuseUrl' in textures[0]||
      geometry.length!==1||geometry[0].character!=='Female 1'||
      geometry[0].morphs?.length!==1||morph?.name!==name||Number(morph.value)!==1||
      morph.uid!=='Custom/Atom/Person/Morphs/female/Humanoit/'+name+'.vmi'||!files[morph.uid])
      throw Error('预设或场景的角色、形态或皮肤贴图引用错误。')
  }
}

export function delivery(element,save){
  element.innerHTML=`
    <div class="vf-row">
      <strong>03　VaM 1.x 角色包</strong>
      <button class="vf-main vf-end" data-character>保存角色包 ZIP</button>
      <button data-install>安装到 VaM 目录</button>
    </div>
    <p data-delivery-status aria-live="polite"></p>
    <label data-plugin><input type="checkbox">直接安装时一并写入可选动作脚本</label>
    <label data-review-plugin hidden><input type="checkbox">直接安装时一并写入三视图检查脚本</label>
    <p data-capture hidden class="vf-tip">在 VaM 桌面模式打开测试场景，给 Person 加载 Custom/Scripts/Humanoit/PortraitReview.cs。待皮肤显示后点「Save three views」。正脸、45° 和侧脸保存在 Saves/PluginData/Humanoit 中，重点看下颌与耳前肤色。</p>
    <p class="vf-tip"><span data-scope></span>含头部形态、外观预设、测试场景与可选动作脚本。不含原照片和基模。场景不会自动运行脚本。</p>
    <details>
      <summary>本地加载与动作测试</summary>
      <p data-paths></p>
      <p>关闭 VaM 后按原目录结构解压，保留已有文件。重新启动或刷新自定义形态。动作测试需在 Person 的 Plugins 中加载 Custom/Scripts/Humanoit/PortraitMotion.cs。Play Test 只驱动可用通道，Stop and Restore 用于复位。VR 可用 VaM 触发器调用相同动作。</p>
    </details>`
  const $=key=>element.querySelector('[data-'+key+']')
  const button=$('install'),download=$('character'),status=$('delivery-status')
  const canInstall=typeof window.showDirectoryPicker==='function'&&window.self===window.top
  button.hidden=$('plugin').hidden=!canInstall
  let current=null
  download.onclick=()=>{if(current)save.show(current.name+'-VaM.zip',current.zip,'application/zip')}
  button.onclick=async()=>{
    if(!current||button.disabled)return
    const item=current,files={...item.files}
    if($('plugin').querySelector('input').checked)files[motionPath]=item.all[motionPath]
    if(item.all[reviewPath]&&$('review-plugin').querySelector('input').checked)files[reviewPath]=item.all[reviewPath]
    button.disabled=true
    status.textContent='请选择 VaM 根目录。安装前将检查同名文件。'
    try{
      const root=await window.showDirectoryPicker({mode:'readwrite'})
      if(item!==current)return
      const {written,reused}=await installFiles(root,files)
      if(item===current)status.textContent='安装文件已回读。新写入 '+written.length+' 份，复用 '+reused.length+' 份。尚未在 VaM 中运行。'
    }catch(e){
      if(item===current)status.textContent=e.name==='AbortError'?'已取消目录选择。':e.message
    }finally{button.disabled=false}
  }
  function clear(){
    current=null
    $('plugin').querySelector('input').checked=false
    $('review-plugin').querySelector('input').checked=false
    $('review-plugin').hidden=$('capture').hidden=true
  }
  function prepare(result){
    clear()
    $('scope').textContent=result.skin?.decal?
      '含私人面部原色和头皮、耳朵、颈部的透明叠加贴图。预设和场景保留 Female 1 的原生躯干底色。':result.skin?
      '含私人面部贴图。预设和场景使用 Female 1，耳朵、头皮及颈部沿用原生躯干贴图。':
      '不含自定义皮肤贴图。'
    try{
      const {name}=result
      current={name,...characterFiles(result)}
      $('capture').hidden=!result.skin
      $('review-plugin').hidden=!result.skin||!canInstall
      status.textContent=name+'-VaM.zip 已生成并校验。'+(result.skin?'已核对场景和预设的贴图引用。':'')+'尚未在 VaM 中运行。'+(canInstall?'可直接安装，已有不同内容的文件不会被覆盖。':'当前窗口不支持直接写入目录，可保存 ZIP。')
      $('paths').textContent='测试场景为 Saves/scene/Humanoit/'+name+'.json。也可在女性 Person 的外观预设中选择 '+name+'，核对同名头部形态为 1。'
    }catch(e){
      $('paths').textContent=''
      status.textContent='角色包未完成。'+e.message+' 可单独保存 Morph。'
    }
    download.disabled=button.disabled=!current
    return current?.zip
  }
  return {prepare,clear}
}
