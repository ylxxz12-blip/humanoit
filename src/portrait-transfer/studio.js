import {zipSync} from 'fflate'
import {attachUV,readG2} from './g2.js'
import {glbId,readHead,labels,seedMarks,suggestBaseMarks} from './source.js'
import {frameFor,raster} from './view.js'
import {savePanel} from './save.js'
import {recovery} from './recovery.js'
import {delivery} from './character.js'

const html=`
  <div class="vf-row"><small>HUMANOIT　 /　 VaM 1.x</small><button class="vf-end" data-close>关闭</button></div>
  <h2>Genesis 2 Female · 角色转换</h2>
  <p>只在当前浏览器内计算。请使用有权使用的原始女性基模。这里仅处理头部皮肤，眼球、口腔和身体保持原位。</p>
  <p role="status" aria-live="polite">选择 GNM 参考头模和 G2F 基模。无需上传照片。</p>
  <fieldset data-edit>
    <div class="vf-grid">
      <div class="vf-card"><strong>01　参考头模</strong><small data-file="source">GNM 导出的 Skin 或白模 GLB</small>
        <input type="file" accept=".glb" aria-label="参考头模 GLB" name="source">
        <button data-change hidden>更换头模</button>
        <button data-restore hidden>恢复预载头模</button></div>
      <label class="vf-card"><strong>02　Genesis 2 Female</strong><small data-file="base">女性基础包 ZIP 或 Genesis2Female.dsf</small>
        <input type="file" accept=".dsf,.zip" aria-label="G2F 基模 ZIP 或 DSF" name="base"></label>
    </div>
    <div class="vf-row" data-skin-options hidden>
      <label><input type="checkbox" data-skin checked>转换面部原色</label>
      <label><input type="checkbox" data-4k>使用 4K 输出（默认 2K）</label>
      <label><input type="checkbox" data-neck>头颈肤色过渡（占用躯干贴花槽）</label>
      <label data-add-uv hidden>补选 Base Female.dsf <input type="file" accept=".dsf" data-uv></label>
    </div>
    <p class="vf-tip" data-uv-info></p>
    <div class="vf-row">
      <select aria-label="当前定位点"></select>
      <button data-next>下个缺失点</button><button data-clear>清除这一对</button>
      <button data-zoom class="vf-end" aria-pressed="false">放大面部</button>
    </div>
    <div class="vf-grid" data-picker>
      <div class="vf-model"><span>参考头模<b data-count="source"></b></span><p>选择 GLB，或从精修白模进入</p><canvas hidden aria-label="在参考头模上标记"></canvas></div>
      <div class="vf-model"><span>G2F 基模<b data-count="base"></b></span><p>在官方产品库找 Genesis 2 Female Starter Essentials。请保留原始顶点顺序，G8 文件不兼容。</p><canvas hidden aria-label="在 G2F 基模上标记"></canvas></div>
    </div>
    <p data-guide></p>
    <p class="vf-tip">左右按画面方向。前 13 对必填。14–18 为可选鼻梁和眉弓点，成对时参与拟合。选编号后点击白模即可调整。橙色为当前点，圆点是估计位置，鼻底取鼻小柱与上唇交界处。</p>
    <div class="vf-row"><label>Morph 名称　<input type="text" maxlength="64" value="PortraitHead" aria-label="Morph 名称"></label>
      <label><input type="checkbox" data-auto>定位齐全后自动拟合</label>
      <button class="vf-main vf-end" data-run disabled>拟合并检查</button>
    </div>
  </fieldset>
  <button data-cancel hidden>取消拟合</button>
  <section data-view hidden>
    <div class="vf-row" style="margin-top:16px">
      <button data-view-id="0">正脸</button><button data-view-id="1">45°</button><button data-view-id="2">侧脸</button>
      <button data-mode hidden>切换白模</button>
      <button class="vf-end" data-back>返回定位</button>
    </div>
    <p class="vf-tip" data-skin-result></p>
    <div class="vf-review">
      <div class="vf-model"><span>参考 · 已配准</span><canvas aria-label="配准后参考白模"></canvas></div>
      <div class="vf-model"><span>G2F · 回读</span><canvas aria-label="回读的形态白模"></canvas></div>
      <div class="vf-model"><span>视线深度差</span><canvas aria-label="面部深度误差图"></canvas></div>
    </div>
    <p>深度差　0 <i class="vf-scale"></i> ≥3 mm　紫色为目标缺失。仅评估参考脸部范围，两侧不含独立眼球。</p>
    <strong class="vf-report"></strong>
    <table class="vf-metrics">
      <thead><tr><th>角度</th><th>深度中位</th><th>深度 P95</th><th>轮廓 P95</th><th>缺失率</th></tr></thead>
      <tbody></tbody>
    </table>
    <p class="vf-tip">距离单位为毫米。可见面部的深度差和含耳轮廓需分别检查，缺失像素不计入深度误差。</p>
    <p data-summary></p>
    <p class="vf-tip">P95 表示 95% 的采样误差不超过该值。头部外轮廓逐行比较，包含可见耳部。正脸取两侧，斜侧和侧脸取朝前一侧。侧面深度源自重建，无法据此判断与真人有几成相似。</p>
    <section class="vf-delivery" data-delivery></section>
    <div class="vf-row">
      <button data-report>保存误差报告</button><button data-board>保存三视图</button>
      <button class="vf-end" data-export>仅导出 Morph ZIP</button>
    </div>
    <div data-save-panel hidden></div>
    <p class="vf-tip">解压到 VaM 1.x 根目录，确认同名文件不会被覆盖，执行 Reload Custom Morphs。逐档检查眼睑、嘴角和颈部，另测眨眼和张口。此版本不含表情分离与关节修正。</p>
  </section>
  <aside data-recovery hidden></aside>`

function morphZip(output){
  const path='Custom/Atom/Person/Morphs/female/Humanoit/'+output.name
  return zipSync({[path+'.vmi']:output.vmi,[path+'.vmb']:output.vmb})
}

function paint(canvas,size,rgba){
  canvas.width=canvas.height=size
  const ctx=canvas.getContext('2d')
  ctx.putImageData(new ImageData(rgba,size,size),0,0)
  return ctx
}

function makeBoard(output,color=!!output.skin){
  const size=output.views[0].size
  const board=document.createElement('canvas'),tile=document.createElement('canvas')
  board.width=size*3;board.height=3*(size+62)
  const ctx=board.getContext('2d')
  ctx.fillStyle='#263746'
  ctx.fillRect(0,0,board.width,board.height)
  ctx.fillStyle='#ecf1f4';ctx.font='25px sans-serif'
  for(const [row,{angle,source,fitted,heat,metrics}] of output.views.entries()){
    const y=row*(size+62)
    const view=output.views[row]
    const desc=[angle+'°   参考头模'+(color?' · 原色':''),
      color?(output.skin?.decal?'G2F 面部与头颈 · 灰色底材模拟':'G2F 面部 JPEG · 灰区保留原生材质'):'G2F 回读    轮廓 P95 '+metrics.contourMm.p95.toFixed(2)+' mm',
      '深度差中位 '+metrics.depthMm.median.toFixed(2)+' mm    P95 '+metrics.depthMm.p95.toFixed(2)+' mm']
    for(const [col,pixels] of [color?view.skinSource:source,color?view.skinTarget:fitted,heat].entries()){
      ctx.fillText(desc[col],col*size+24,y+39)
      paint(tile,size,pixels)
      ctx.drawImage(tile,col*size,y+62)
    }
  }
  return board
}

function viewModel(mesh,zoom){
  const frame=frameFor(mesh)
  if(zoom){
    frame.width*=.60
    frame.center[1]-=frame.width*.075
  }
  return raster(mesh,frame,0,850)
}

export function studio(root,{makeWorker,initial,loadBase=readG2,close,recoveryKey,autoFit=false}){
  root.classList.add('vam-fit')
  root.innerHTML=html
  const $=selector=>root.querySelector(selector)
  const all=selector=>[...root.querySelectorAll(selector)]
  const status=$('[role=status]'),edit=$('[data-edit]'),results=$('[data-view]'),run=$('[data-run]')
  const list=$('select'),cancel=$('[data-cancel]'),name=$('[type=text]')
  const pickers=all('[data-picker] canvas')
  const sides=['source','base'],meshes={},views={}
  const sourceFile=$('[name=source]'),change=$('[data-change]'),restore=$('[data-restore]')
  const backup=recovery($('[data-recovery]'),recoveryKey)
  const automatic=$('[data-auto]')
  automatic.checked=autoFit
  const skin=$('[data-skin]'),large=$('[data-4k]'),uvFile=$('[data-uv]'),mode=$('[data-mode]')
  const neck=$('[data-neck]')
  let color=false,angleId=0
  const wantsSkin=()=>!!meshes.source?.texture&&skin.checked
  skin.onchange=refresh
  uvFile.onchange=async()=>{
    const file=uvFile.files[0]
    if(!file||!meshes.base)return
    uvFile.value=''
    edit.disabled=loading=true
    try{
      if(!file.size||file.size>128*1024**2)throw Error('UV 文件尺寸无效。')
      await attachUV(meshes.base,new Uint8Array(await file.arrayBuffer()))
      tell('已读入 Base Female UV。')
    }catch(e){tell(e.message,true)}
    finally{edit.disabled=loading=false;if(!closed)refresh()}
    if(!closed&&meshes.base.uv&&automatic.checked&&!run.disabled)run.click()
  }
  let preset=null,activeSource=null
  let zoom=false,output=null,worker=null,closed=false,loading=false
  for(const [i,text] of labels.entries())list.add(new Option(text,i))
  function tell(message,error=false){
    status.textContent=message
    status.dataset.error=String(error)
  }
  const missing=i=>sides.some(key=>!meshes[key]?.marks[i])
  function next(){
    for(let j=1;j<=labels.length;j++){
      const i=(list.selectedIndex+j)%labels.length
      if(missing(i)){list.selectedIndex=i;return}
    }
  }
  function refresh(){
    const n=labels.slice(0,13).filter((_,i)=>!missing(i)).length
    for(const key of sides){
      const marks=meshes[key]?.marks
      $('[data-count="'+key+'"]').textContent=marks?'　'+marks.slice(0,13).filter(Boolean).length+'/13':''
    }
    const i=list.selectedIndex
    const needed=sides.filter(key=>!meshes[key]?.marks[i]).map(key=>key==='source'?'左侧':'右侧')
    $('[data-guide]').textContent=!meshes.source?'请选择参考头模。':!meshes.base?
      '下一步只需在右侧选择 Genesis 2 Female ZIP 或 DSF。':n===13?
      '13 对已齐。请核对右侧预估的 6 鼻底、7 下巴、10 和 11 两侧鼻翼，再点「拟合并检查」。':
      needed.length?'请在'+needed.join('和')+'点选 '+(i+1)+' 号「'+labels[i]+'」。':'点击「下个缺失点」继续。'
    for(const [i,text] of labels.entries())list.options[i].text=(i+1)+'　'+text+(i>=13?'（选填）':'')+(missing(i)?'':'　✓')
    for(const [key,view] of Object.entries(views)){
      const canvas=pickers[sides.indexOf(key)]
      const ctx=paint(canvas,view.size,view.rgba)
      meshes[key].marks.forEach((point,i)=>{
        if(!point)return
        const active=i===list.selectedIndex
        const [x,y]=view.screen(point)
        ctx.beginPath()
        ctx.arc(x,y,active?9:6,0,2*Math.PI)
        ctx.fillStyle=active?'#ff9955':'#79f2cf'
        ctx.fill();ctx.lineWidth=2.4;ctx.strokeStyle='#172832';ctx.stroke()
        if(active){
          ctx.font='bold 24px system-ui'
          ctx.strokeText(i+1,x+13,y-10);ctx.fillText(i+1,x+13,y-10)
        }
      })
    }
    const base=meshes.base,source=meshes.source
    $('[data-skin-options]').hidden=!source?.texture
    $('[data-add-uv]').hidden=!wantsSkin()||!base||!!base.uv
    large.disabled=!wantsSkin()
    neck.disabled=!wantsSkin()
    $('[data-uv-info]').textContent=source?.textureError?'仅有白模。'+source.textureError:
      !wantsSkin()?'':!base?'将从 G2F 女性主包读取 Base Female UV。':base.uv?
      '已载入 '+base.uvLabel+' UV。面部原色将写入角色包。':
      (base.uvError||'未找到 UV。')+' 取消「转换面部原色」可仅做形态。'
    run.disabled=n!==13||loading||(wantsSkin()&&!base?.uv)
    run.textContent='拟合并检查　'+n+'/13'
  }
  function install(key,mesh,label){
    const view=viewModel(mesh,zoom)
    if(key==='base')suggestBaseMarks(mesh.marks,zoom?viewModel(mesh,false):view)
    meshes[key]=mesh
    views[key]=view
    const picker=pickers[sides.indexOf(key)]
    picker.hidden=false;picker.previousElementSibling.hidden=true
    $('[data-file="'+key+'"]').textContent=label+' · '+new Set(mesh.index).size.toLocaleString()+' 点'
    const first=labels.slice(0,13).findIndex((_,i)=>missing(i))
    list.selectedIndex=first<0?5:first
    tell(key==='base'?'已核对 G2F 拓扑。定位点为可调整的预估位置。':
      mesh.marks.length?'参考头模已就绪。已载入正脸姿态与定位点。':'当前 GLB 没有配套定位点，请在左侧标点或恢复预载头模。')
  }
  function clearSide(key){
    delete meshes[key];delete views[key]
    const picker=pickers[sides.indexOf(key)]
    picker.hidden=true;picker.previousElementSibling.hidden=false
    $('[data-file="'+key+'"]').textContent='等待重新选择'
  }
  async function load(key,promise,preload=false){
    loading=edit.disabled=true
    if(key==='base')clearSide(key)
    tell('正在本机读取网格…')
    try{
      const entry=await promise
      if(closed)return
      if(entry===activeSource){
        tell('识别到相同的头模，已保留当前姿态和定位点。')
        return
      }
      install(key,entry.mesh,entry.label)
      if(key==='source'){
        if(preload)preset=entry
        activeSource=entry
        sourceFile.hidden=!!preset
        change.hidden=!preset
        restore.hidden=!preset||entry===preset
      }
    }catch(e){if(!closed)tell(e.message,true)}
    finally{loading=edit.disabled=false;if(!closed)refresh()}
    if(!closed&&key==='base'&&automatic.checked&&!run.disabled)run.click()
  }
  async function fromFile(key,file){
    const max=key==='source'?160:/\.zip$/i.test(file.name)?768:128
    if(!file.size||file.size>max*1024**2)throw Error('请选择非空文件，最大 '+max+' MiB。大压缩包请先解压后选择 DSF。')
    const bytes=await file.arrayBuffer()
    if(key==='source'){
      const id=await glbId(bytes)
      if(id&&(id===activeSource?.id||id===activeSource?.skinId))return activeSource
      if(id&&(id===preset?.id||id===preset?.skinId))return preset
      return {mesh:readHead(bytes),label:'已读 GLB',id}
    }
    const mesh=await loadBase(new Uint8Array(bytes))
    mesh.marks=seedMarks(mesh)
    return {mesh,label:'基础头部皮肤'}
  }
  change.onclick=()=>sourceFile.click()
  restore.onclick=()=>load('source',Promise.resolve(preset))
  for(const [id,key] of sides.entries()){
    const field=$('[name="'+key+'"]')
    field.onchange=()=>{
      const file=field.files[0]
      if(!file)return
      if(key==='source')field.value=''
      load(key,fromFile(key,file))
    }
    const canvas=pickers[id]
    canvas.onclick=event=>{
      if(worker||loading||output)return
      const box=canvas.getBoundingClientRect()
      const p=views[key].pick((event.clientX-box.x)*canvas.width/box.width-.5,(event.clientY-box.y)*canvas.height/box.height-.5)
      if(!p){tell('请选择可见皮肤区域，眼角可选紧邻眼眶的皮肤。',true);return}
      const i=list.selectedIndex
      meshes[key].marks[i]=p
      if(!missing(i))next()
      tell('已更新'+(id?'基模':'参考')+'的'+labels[i]+'。请核对两侧位置。')
      refresh()
    }
  }
  list.onchange=refresh
  $('[data-next]').onclick=()=>{next();refresh()}
  $('[data-clear]').onclick=()=>{for(const mesh of Object.values(meshes))mesh.marks[list.selectedIndex]=null;refresh()}
  $('[data-zoom]').onclick=e=>{
    zoom=!zoom;e.currentTarget.setAttribute('aria-pressed',String(zoom))
    for(const key of Object.keys(meshes))views[key]=viewModel(meshes[key],zoom)
    refresh()
  }
  function show(i){
    angleId=i
    const view=output.views[i]
    mode.hidden=!output.skin
    mode.textContent=color?'切换白模':'查看肤色'
    const labels=all('.vf-review .vf-model span')
    labels[0].textContent=color?'参考 · 原色':'参考 · 已配准'
    labels[1].textContent=color?(output.skin.decal?'G2F · 面部与头颈':'G2F · 面部 JPEG'):'G2F · 回读'
    for(const [col,key] of [color?'skinSource':'source',color?'skinTarget':'fitted','heat'].entries()){
      paint(all('[data-view] canvas')[col],view.size,view[key])
    }
    all('[data-view-id]').forEach((b,j)=>b.setAttribute('aria-pressed',String(j===i)))
    const {depthMm,contourMm,visible,unmatched}=view.metrics
    $('.vf-report').textContent=view.angle+'°　深度差中位数 '+depthMm.median.toFixed(2)+' mm　·　深度差 P95 '+depthMm.p95.toFixed(2)+' mm　·　轮廓 P95 '+contourMm.p95.toFixed(2)+' mm　·　缺失 '+unmatched+' / '+visible+' 像素'
  }
  for(const [i,btn] of all('[data-view-id]').entries())btn.onclick=()=>show(i)
  mode.onclick=()=>{color=!color;show(angleId)}
  function stop(){
    worker?.terminate()
    worker=null;edit.disabled=false;cancel.hidden=true;edit.inert=false
  }
  run.onclick=()=>{
    if(worker||loading||run.disabled)return
    try{
      worker=makeWorker()
      edit.disabled=edit.inert=true;cancel.hidden=false
      worker.onerror=e=>{stop();tell(e.message||'计算线程启动失败，请使用新版 Chrome 或 Edge。',true)}
      worker.onmessage=({data})=>{
        if(data.progress)return tell(data.progress)
        stop()
        if(data.error){tell(data.error,true);return}
        output=data.output
        const {fit,morphDeltas,correspondences}=output.report
        const table=$('.vf-metrics tbody')
        table.replaceChildren()
        for(const {angle,depthMm,contourMm,unmatched,visible} of output.report.views){
          const row=table.insertRow()
          for(const value of [angle+'°',depthMm.median.toFixed(2),depthMm.p95.toFixed(2),
            contourMm.p95.toFixed(2),(unmatched*100/visible).toFixed(2)+'%'])row.insertCell().textContent=value
        }
        const caution=fit.pinRmsMm>2||fit.surfaceAfterMm>fit.surfaceBeforeMm||fit.surfaceAfterMm>4
        const contour=output.report.views.some(v=>v.contourMm.p95>5)
        tell(caution?'残差较大，建议返回检查定位点和颈部。':contour?
          '外轮廓 P95 超过 5 mm，请核对耳部和下颌。':'Morph 回读完成。请逐一检查三视图和五官后再导出。',caution||contour)
        $('[data-summary]').textContent=correspondences+' 对定位点 RMS '+fit.pinRmsMm.toFixed(2)+' mm　·　目标顶点至参考面 P95 '+fit.surfaceBeforeMm.toFixed(2)+' → '+fit.surfaceAfterMm.toFixed(2)+' mm　·　'+morphDeltas+' 条位移　·　'+fit.guardVertices+' 个点受到防翻转限制'
        if(fit.protectedEarVertices)$('[data-summary]').textContent+='　·　保留基模耳廓 '+fit.protectedEarVertices+' 点，耳部至参考面 P95 '+fit.earP95Mm.toFixed(2)+' mm'
        edit.hidden=true;results.hidden=false
        color=!!output.skin
        const {skin:proof,skinError}=output.report
        if(skinError)tell('贴图转换失败，未生成角色包。可返回定位后重试或单独导出 Morph。',true)
        $('[data-skin-result]').textContent=skinError?'面部贴图未生成，仅保留形态。'+skinError:
          proof?'面部原色 '+proof.size+' × '+proof.size+' · '+proof.uv+' · 已投射 '+(100*proof.projected/proof.texels).toFixed(2)+'% 的面部 UV 像素。'+
            (proof.neck?'头颈 PNG 以灰色底材模拟渐变。':'灰色为躯干贴图区域。')+'脸颈色差须在 VaM 中检查。':''
        show(0)
        const archive=character.prepare(output)
        if(backup)backup.remember(output,makeBoard(output),morphZip(output),archive)
      }
      worker.postMessage({source:meshes.source,base:meshes.base,name:name.value.trim(),
        skinSize:wantsSkin()?(large.checked?4096:2048):0,neckDecal:wantsSkin()&&neck.checked})
      tell('准备配准…')
    }catch(e){stop();tell(e.message,true)}
  }
  cancel.onclick=()=>{stop();tell('已取消。定位点仍保留。')}
  const files=savePanel($('[data-save-panel]'))
  const character=delivery($('[data-delivery]'),files)
  $('[data-back]').onclick=()=>{files.clear();character.clear();results.hidden=true;edit.hidden=false;output=null;tell('可修改定位点并重新拟合。')}
  $('[data-report]').onclick=()=>files.show(output.name+'-metrics.json',JSON.stringify(output.report,null,2),'application/json')
  $('[data-board]').onclick=()=>files.show(output.name+'-views.png',makeBoard(output,color),'image/png')
  $('[data-export]').onclick=()=>files.show(output.name+'-Morph.zip',morphZip(output),'application/zip')
  $('[data-close]').hidden=!close
  $('[data-close]').onclick=close||null
  refresh()
  if(initial)load('source',initial,true)
  return ()=>{closed=true;stop();files.clear();character.clear();backup?.clear();root.replaceChildren()}
}
