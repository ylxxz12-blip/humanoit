import {forms,optics,blankCamera} from '../portrait/retouch/parameters.js'
import {describe,difference,restore} from '../portrait/retouch/history.js'
import {calibrate} from '../portrait/retouch/calibration.js'
import {fitDepth} from '../portrait/retouch/depth-fit.js'

const menu={depth:'深度',form:'五官',sculpt:'雕刻',paint:'贴图',lens:'相机',history:'记录'}
const modes={sculpt:'雕刻',paint:'修色'}
const hint={
  depth:'横拖五官调深度，向右增加　·　按住 Alt 拖动旋转　·　滚轮缩放',
  form:'选择项目后横拖控制点或对应一侧的脸　·　Shift 微调　·　Alt 旋转',
  sculpt:'点选表面并拖动　·　深度模式向右凸起　·　Alt 旋转',
  paint:'点选皮肤，横拖调明度　·　调节修复和半径　·　Alt 旋转',
  lens:'拖动模型平移机位　·　用配对标记求解　·　Alt 旋转',
  history:'左栏可切换至修改前　·　选择一条记录可恢复到该次修改前'
}
const pointFields={
  sculpt:[['radius','半径',2,50,'mm'],['dx','横移',-3,3,'mm'],['dy','升降',-3,3,'mm'],['dz','深度',-3,3,'mm']],
  paint:[['radius','半径',2,50,'mm'],['heal','修复',0,100,'%'],['light','明度',-60,60,''],['warm','暖度',-40,40,''],['saturation','饱和度',-100,100,'%']]
}
const defaults={sculpt:{radius:14,dx:0,dy:0,dz:0},paint:{radius:10,heal:0,light:0,warm:0,saturation:0}}
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))
const element=(tag,cls,text)=>{
  const el=document.createElement(tag)
  el.className=cls
  if(text!=null)el.textContent=text
  return el
}
function button(label,click,cls=''){
  const el=element('button',cls,label)
  el.onclick=click
  return el
}
const active=(el,on)=>el.setAttribute('aria-pressed',String(on))
function heading(p,text){p.append(element('h4','',text))}
function note(p,text){p.append(element('p','tool-note',text))}
const format=number=>Number(number.toFixed(2))

export function mountTools({$,get,edit,end,message,redraw,display,dragging,download,task}){
  const tabs=element('div','tabs'),tools=element('div','tools')
  $('aside').prepend(tabs)
  $('#fields').after(tools)
  const mask=element('div','probes'),targets=element('div','probes')
  $('#model').append(mask)
  $('#baseline').append(targets)
  let mode='depth',chosen=forms[0],plane=false,newPoint=true
  let rows=[],refresh=()=>{},index=-1,marking=false,pending=null,matches=[],scopes={}
  const actions={}
  const depthViews=new Map()
  for(const [id,label] of Object.entries(menu)){
    const tab=button(label,()=>switchTab(id))
    tab.id='tab-'+id
    actions[id]=tab
    tabs.append(tab)
  }
  function reset(){
    depthViews.clear()
    mode='depth';chosen=forms[0];matches=[];pending=null;marking=plane=false
    newPoint=true;index=-1;scopes=structuredClone(defaults)
    build()
  }
  function switchTab(id){
    mode=id
    pending=null;marking=false
    index=(get().state[id]?.length??0)-1
    newPoint=true
    if(id==='paint')display('color')
    if(id==='form')display('pins')
    build()
    redraw()
  }
  function row(parent,id,label,min,max,unit,read,write,disabled=()=>false,choose=()=>{}){
    const box=element('div','field extra')
    const lab=element('label','',label),range=element('input',''),num=element('input','')
    lab.htmlFor=range.id='t-'+id
    range.type='range';num.type='number'
    num.setAttribute('aria-label',label+' '+unit)
    const step=unit==='%'&&max===100||unit===''?1:.01
    for(const input of [range,num]){
      input.min=min;input.max=max;input.step=step
    }
    const commit=(n,done)=>{
      if(!Number.isFinite(n))return redraw()
      write(format(clamp(n,min,max)),done)
    }
    range.oninput=()=>commit(range.valueAsNumber,false)
    range.onchange=()=>end('滑块')
    num.onchange=()=>commit(num.valueAsNumber,true)
    box.onpointerdown=choose
    const reset=button('↺',()=>commit(min>0?defaults[mode].radius:0,true))
    reset.title=label+'复位'
    box.append(lab,range,num,element('small','',unit),reset)
    parent.append(box)
    rows.push(()=>{
      const n=read(),origin=min<0?0:min
      range.value=n;num.value=format(n)
      const percent=x=>100*(x-min)/(max-min)+'%'
      range.style.setProperty('--lo',percent(Math.min(n,origin)))
      range.style.setProperty('--hi',percent(Math.max(n,origin)))
      range.disabled=num.disabled=reset.disabled=!!disabled()
      box.classList.toggle('active',mode==='form'&&chosen.id===id)
    })
  }
  function changeForm(d,f,n,side){
    if(f.pair){
      if(d.mirror)d.form[f.id]=[n,n]
      else d.form[f.id][side]=n
    }else d.form[f.id]=n
  }
  function makeForm(){
    const notice=element('p','tool-note warn')
    tools.append(notice)
    if(get().head.canBindLids){
      const box=element('input','')
      box.type='checkbox'
      const label=element('label','local-pair')
      label.append(box,document.createTextNode('上下眼睑按本人定位点调整'))
      tools.append(label)
      box.onchange=()=>edit(d=>{d.bindLids=box.checked},true,'眼睑定位')
      rows.push(()=>{box.checked=get().state.bindLids;box.disabled=get().state.lock})
    }
    forms.forEach((f,i)=>{
      const title={0:'脸型与鼻部',4:'眼距、眼睑与眼角',12:'虹膜与视线',15:'嘴唇与神态'}[i]
      if(title)heading(tools,title)
      row(tools,f.id,f.label,-f.max,f.max,f.unit,()=>{
        const {state,side}=get()
        return f.pair?state.form[f.id][side]:state.form[f.id]
      },(n,done)=>edit(d=>changeForm(d,f,n,get().side),done,'滑块'),()=>get().state.lock,
      ()=>{chosen=f;get().view.refresh();draw()})
    })
    refresh=()=>{
      notice.textContent=get().state.lock?'五官会改变正面。关闭上方「锁定正面」后即可调整。':
        '正面已解锁。横移正值向外，视线正值向画面右侧或上方。'
      notice.classList.toggle('warn',get().state.lock)
    }
  }
  function makeBrush(id){
    const title=modes[id],skin=id==='paint'
    if(skin){
      const check=button('原尺寸预览',()=>task('正在计算原尺寸贴图…',()=>{
        display('color')
        get().view.refreshTexture(true)
        message('已切换至原尺寸贴图。继续调色会恢复快速预览。')
      }),'outline')
      check.id='full-map'
      tools.append(check)
    }
    heading(tools,'局部'+title)
    const prompt=element('p','tool-note')
    const items=element('select','')
    items.setAttribute('aria-label',title+'点')
    items.id='point-list'
    items.onchange=()=>{
      index=Number(items.value);newPoint=false;redraw()
    }
    const add=button('新增点',()=>{newPoint=true;redraw()})
    const del=button('删除',()=>{
      if(index<0)return
      edit(d=>d[id].splice(index,1),true,title)
      index=get().state[id].length-1;newPoint=index<0;redraw()
    })
    const bar=element('div','mini-actions')
    bar.append(items,add,del)
    tools.append(bar,prompt)
    let flat,depth
    if(!skin){
      const axes=element('div','seg')
      depth=button('前后深度',()=>{plane=false;redraw()})
      flat=button('横移 / 升降',()=>{plane=true;redraw()})
      axes.append(depth,flat);tools.append(axes)
    }
    const mir=element('input','')
    mir.type='checkbox';mir.id='local-pair'
    const pair=element('label','local-pair')
    pair.append(mir,document.createTextNode('此点同时作用于对侧'))
    tools.append(pair)
    function write(key,v,done){
      if(newPoint||index<0){
        scopes[id][key]=v;redraw()
      }else edit(d=>{d[id][index][key]=v},done,'滑块')
    }
    mir.onchange=()=>write('pair',mir.checked,true)
    for(const [key,label,min,max,unit] of pointFields[id]){
      row(tools,id+'-'+key,label,min,max,unit,()=>{
        const point=get().state[id][index]
        return (newPoint||!point?scopes[id]:point)[key]
      },(n,done)=>write(key,n,done),()=>get().state.lock&&['dx','dy'].includes(key))
    }
    note(tools,skin?'修复从周围皮肤取色，明度和暖度只影响选中区域。导出烘焙至原分辨率。':'点模型任意位置可新增局部变形。拖动已有圆点调整同一位置。正面锁定时仅允许深度。')
    if(skin){
      heading(tools,'多视角贴图融合')
      note(tools,'调高参考图权重，将可见皮肤投射到同一套 UV。自动避开眼唇和遮挡。建议从 10% 开始。')
      get().head.views.forEach((_,i)=>{
        row(tools,'blend-'+i,'0'+(i+1)+' '+get().head.viewLabel(get().state,i),0,100,'%',()=>get().state.blend[i],
          (n,done)=>edit(d=>{d.blend[i]=n},done,'滑块'),
          ()=>!get().head.tex||!get().photos.has(i)&&!get().state.blend[i])
      })
      tools.append(button('清空融合权重',()=>edit(d=>d.blend.fill(0),true,'融合'),'outline'))
    }
    let prev=''
    refresh=()=>{
      const {head,state}=get(),pts=state[id]
      if(!pts.length){index=-1;newPoint=true}
      else index=clamp(index,0,pts.length-1)
      const labels=pts.map((p,i)=>'#'+(i+1)+' '+head.label(p.vertex)+' · v'+p.vertex)
      if(prev!==labels.join()||!items.options.length){
        prev=labels.join()
        items.replaceChildren(...(labels.length?labels:['尚无局部点']).map((t,i)=>new Option(t,i)))
      }
      items.value=index;items.disabled=del.disabled=index<0
      active(add,newPoint)
      if(!skin){
        if(state.lock)plane=false
        flat.disabled=state.lock;active(flat,plane);active(depth,!plane)
      }
      const ready=!skin||head.tex
      prompt.textContent=!ready?'此头模缺少可编辑的 PNG 皮肤贴图。':newPoint?'设置参数后在模型上点选或拖动。':'正在调整 '+labels[index]+'，点其他位置可新增。'
      mir.checked=newPoint?scopes[id].pair??state.mirror:pts[index].pair
    }
  }
  function makeLens(){
    const title=element('h4',''),bar=element('div','mini-actions'),label=element('p','tool-note')
    const pair=button('标记对应点',()=>{
      marking=!marking
      if(marking)display('reference')
      pending=null;redraw()
    })
    pair.id='mark-pairs'
    const solve=button('求解机位',()=>{
      try{
        const {head,state,index:i}=get()
        const p=head.posed(state,state.pose,state.strength)
        const result=calibrate(head.views[i],state.cameras[i],matches.map(m=>({...m,xyz:Array.from(p.subarray(m.vertex*3,m.vertex*3+3))})))
        if(result.after>result.before)throw Error('误差未下降，保留原机位。')
        const report='机位 '+(i+1)+' · 1200px 均方根误差 '+result.before.toFixed(2)+' → '+result.after.toFixed(2)+' px'
        edit(d=>{d.cameras[i]=result.offset},true,'相机求解',report)
        marking=false;pending=null;redraw();message(report)
      }catch(error){message(error.message,true)}
    },'accent')
    solve.id='fit-camera'
    const clear=button('清除',()=>{depthViews.delete(get().index);pending=null;matches=[];redraw()})
    bar.append(pair,solve,clear)
    tools.append(title,bar,label)
    const group=element('div','mini-actions'),info=element('p','tool-note')
    const spec=()=>({model:get().head.model,views:[...depthViews.values()]})
    const keep=button('收录此机位',()=>{
      const {index:i,state}=get()
      depthViews.set(i,{view:i+1,pose:state.pose,strength:state.strength,points:structuredClone(matches)})
      pending=null;marking=false;redraw()
    })
    keep.id='keep-depth'
    const fit=button('联合拟合深度',()=>task('正在联合拟合深度…',()=>{
      const {head,state}=get()
      const result=fitDepth(head,state,spec())
      const report='多视角深度 · 1200px 均方根误差 '+result.metrics.views.map(v=>
        '0'+v.view+' '+v.beforePx.toFixed(1)+' → '+v.afterPx.toFixed(1)).join('，')
      edit(d=>{d.values=result.state.values},true,'联合深度',report)
      marking=false;pending=null;redraw();message(report)
    }),'accent')
    fit.id='fit-depth'
    const exportAll=button('导出联合点',()=>download(spec(),'depth-pairs'))
    if(get().head.calibrated){
      heading(tools,'多视角深度')
      group.append(keep,fit,exportAll)
      tools.append(group,info)
      note(tools,'先校准机位并选好表情。每个侧面标记至少 4 个分散、无遮挡的稳定点，避开嘴唇和眼皮。收录夹角超过 15° 的两个以上机位，再锁定正面拟合。标记仅本次打开有效。')
    }
    for(const f of optics){
      row(tools,'cam-'+f.id,f.label,-f.max,f.max,f.unit,()=>{
        const {state,index}=get()
        return state.cameras[index]?.[f.id]??0
      },(n,done)=>edit(d=>{d.cameras[get().index][f.id]=n},done,'滑块'),()=>get().index<0||get().head.views[get().index].ortho&&f.id==='dolly')
    }
    const back=button('重置当前机位',()=>edit(d=>{d.cameras[get().index]=blankCamera()},true,'机位'),'outline')
    const save=button('导出对应点',()=>download({view:get().index+1,points:matches},'pairs'),'outline')
    tools.append(back,save)
    note(tools,'标记至少 4 对分散的点，建议眼角、鼻尖、嘴角和下巴。求解时固定距离。相机调整只影响观察与投射，不改变脸型。')
    refresh=()=>{
      const {index:i,state}=get()
      title.textContent=i<0?'请先选择底部机位':'0'+(i+1)+'　'+get().head.viewLabel(state,i)+' · 机位校准'
      pair.disabled=i<0||!get().photos.has(i)
      solve.disabled=i<0||matches.length<4
      save.disabled=i<0||!matches.length
      back.disabled=i<0
      keep.disabled=i<1||!get().photos.has(i)||matches.length<4
      fit.disabled=depthViews.size<2||!state.lock
      exportAll.disabled=!depthViews.size
      info.textContent=depthViews.size?'已收录 '+[...depthViews.values()].map(v=>
        '0'+v.view+'（'+v.points.length+' 对，表情 '+v.pose+'）').join('、'):'尚未收录辅助机位。'
      label.textContent=matches.length+' 对标记　'+(marking?(pending==null?'先点击右侧模型':'再点击左侧参考图'):'可直接用滑块校准')
      active(pair,marking)
    }
  }
  function makeHistory(){
    const list=element('div','edits'),bar=element('div','mini-actions')
    let summary=false,last=''
    const show=button('每次修改',()=>{summary=false;last='';redraw()})
    const total=button('累计变化',()=>{summary=true;last='';redraw()})
    const save=button('下载明细',()=>{
      const {head,state}=get()
      download(state.history.map(e=>({...e,details:e.changes.flatMap(c=>describe(c,head.label))})),'changes')
    })
    bar.append(show,total,save)
    tools.append(bar,list)
    refresh=()=>{
      const {head,state}=get()
      const key=JSON.stringify(state.history)
      if(last===key)return
      last=key
      active(show,!summary);active(total,summary)
      const entries=summary?[{author:'相对原始模型',changes:difference(head.initial,state)}]:state.history
      list.replaceChildren()
      if(!entries.length)note(list,'暂无修改。鼠标、滑块和脚本每次提交后都会显示在这里。')
      for(let i=entries.length-1;i>=0;i--){
        const e=entries[i],block=element('details','revision')
        block.open=i===entries.length-1
        const caption=element('summary','')
        caption.append(element('b','',summary?e.author:'#'+(i+1)+'　'+e.author),
          element('small','',e.time?new Date(e.time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}):''))
        if(!summary){
          const parts=[...new Set(e.changes.map(c=>describe(c,head.label)[0]?.label?.replace(/ · [左右]$/,'')).filter(Boolean))]
          if(parts.length)caption.append(element('span','edit-tags',parts.join('、')))
        }
        block.append(caption)
        if(e.note)note(block,e.note)
        if(!e.changes.length)note(block,'与原始参数相同。')
        for(const c of e.changes)for(const {label,detail} of describe(c,head.label)){
          const row=element('div','edit-detail')
          row.append(element('span','',label),element('output','',detail))
          block.append(row)
        }
        if(!summary)block.append(button('恢复到这次修改前',()=>{
          try{
            const s=restore(get().state,i,head.check)
            edit(d=>Object.assign(d,s),true,'恢复','回到第 '+(i+1)+' 次修改前')
          }catch(error){message(error.message,true)}
        },'revert'))
        list.append(block)
      }
    }
  }
  function build(){
    tools.replaceChildren();mask.replaceChildren();targets.replaceChildren()
    rows=[];refresh=()=>{}
    $('.hint').textContent=hint[mode]
    $('aside').scrollTop=0
    const caption={depth:'形体调整',form:'五官调整',sculpt:'局部雕刻',paint:'皮肤底色',lens:'机位调整',history:'修改记录'}
    $('.head strong').lastChild.textContent=caption[mode]
    for(const [id,tab] of Object.entries(actions))active(tab,id===mode)
    $('#fields').hidden=mode!=='depth'
    tools.hidden=mode==='depth'
    $('.guards').hidden=!['depth','sculpt','form'].includes(mode)
    if(mode==='form')makeForm()
    if(modes[mode])makeBrush(mode)
    if(mode==='lens')makeLens()
    if(mode==='history')makeHistory()
  }
  function render(){
    const {head,state}=get()
    actions.history.textContent='记录'+(state.history.length?' '+state.history.length:'')
    $('.expression').hidden=!head.poses.length||!['depth','form','lens'].includes(mode)
    $('#pins').disabled=mode!=='depth'&&mode!=='form'
    $('#markers').hidden=mode!=='depth'||!get().pins
    refresh()
    rows.forEach(row=>row())
    draw()
  }
  function dot(layer,key,xy,text,handler,focus=false,radius=0){
    let b=layer.querySelector('[data-point="'+key+'"]')
    if(!b){
      b=element('button','probe')
      b.dataset.point=key
      layer.append(b)
    }
    b.dataset.show='yes';b.hidden=!xy
    b.textContent=text
    if(!xy)return
    b.style.left=xy[0]+'%';b.style.top=xy[1]+'%'
    b.classList.toggle('focus',focus)
    b.onpointerdown=handler
    b.style.pointerEvents=handler?'auto':'none'
    b.style.setProperty('--radius',radius+'px')
  }
  function draw(){
    if(mode==='depth')return
    const {state,head,view,pins,side,scale}=get()
    for(const layer of [mask,targets])for(const b of layer.children)b.dataset.show='no'
    if(mode==='form'&&pins){
      for(const pin of head.formPins){
        if(pin.region!==chosen)continue
        const target=state.bindLids&&pin.lidIndex!=null?{...pin,index:pin.lidIndex}:pin
        dot(mask,pin.side,view.locate(target),'',e=>pointer(e,target),state.mirror||pin.side===side)
      }
    }
    if(modes[mode]){
      state[mode].forEach((p,i)=>{
        const xy=view.locate({index:p.vertex}),focus=i===index&&!newPoint
        dot(mask,i,xy,String(i+1),e=>pointer(e,null,i),focus,focus?view.radius(p.vertex,p.radius):0)
      })
    }
    if(mode==='lens'){
      matches.forEach(({vertex,x,y},i)=>{
        dot(mask,i,view.locate({index:vertex}),String(i+1),null)
        if(!$('#reference').hidden)dot(targets,i,[50+(x-.5)*100*scale,50+(y-.5)*100*scale],String(i+1),null)
      })
      if(pending!=null)dot(mask,'p',view.locate({index:pending}),'+',null,true)
    }
    for(const layer of [mask,targets])for(const b of layer.children)if(b.dataset.show==='no')b.hidden=true
  }
  $('#baseline').onpointerdown=e=>{
    if(mode!=='lens'||!marking||pending==null||$('#reference').hidden)return
    const r=$('#reference').getBoundingClientRect()
    const x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height
    if(x<0||x>1||y<0||y>1)return
    depthViews.delete(get().index)
    matches=matches.filter(p=>p.vertex!==pending)
    matches.push({vertex:pending,x,y});pending=null;redraw()
  }
  function pointer(e,pin,which){
    if(mode==='depth')return false
    if(e.button!==0||e.altKey||!e.isPrimary)return true
    if(mode==='history')return true
    const {state,view,head,index:i}=get()
    const vertex=pin?.index??(which==null?view.hitVertex(e):state[mode][which].vertex)
    if(vertex==null&&mode!=='lens')return true
    e.preventDefault();e.stopImmediatePropagation()
    if(mode==='lens'&&marking){
      if(vertex!=null&&matches.length<40)pending=vertex
      redraw();return true
    }
    if(mode==='lens'&&i<0)return true
    if(mode==='form'&&state.lock){message('先关闭「锁定正面」再调整五官。');return true}
    if(mode==='paint'&&!head.tex){message('该模型没有 PNG 底色图。',true);return true}
    if(modes[mode]&&which==null&&state[mode].length>=128){message('局部点已达 128 个，请选中已有点调整。',true);return true}
    const el=e.currentTarget
    el.setPointerCapture(e.pointerId)
    dragging(true)
    let start,side,author='鼠标'
    if(mode==='form'){
      side=pin?.side??Number(head.base[vertex*3]<0)
      if(chosen.pair)get().setSide(side)
      start=chosen.pair?state.form[chosen.id][side]:state.form[chosen.id]
      redraw()
    }else if(modes[mode]){
      author=modes[mode]
      if(which==null){
        const size=state[mode].length
        const p={vertex,pair:state.mirror,...scopes[mode]}
        if(mode==='sculpt'&&state.lock)p.dx=p.dy=0
        edit(d=>d[mode].push(p),false)
        if(get().state[mode].length===size){
          dragging(false);el.releasePointerCapture(e.pointerId);end(author);return true
        }
        index=get().state[mode].length-1
      }else index=which
      newPoint=false
      start=get().state[mode][index]
      redraw()
    }
    const badge=$('#badge')
    el.onpointermove=m=>{
      if(m.pointerId!==e.pointerId)return
      const x=(m.clientX-e.clientX)/(e.shiftKey?4:1),y=(e.clientY-m.clientY)/(e.shiftKey?4:1)
      badge.hidden=false
      if(mode==='form'){
        const n=format(clamp(start+x*chosen.max/100,-chosen.max,chosen.max))
        edit(d=>changeForm(d,chosen,n,side),false)
        badge.textContent=chosen.label+'　'+n+' '+chosen.unit
      }else if(mode==='lens'){
        edit(d=>{
          d.cameras[i].pan=format(clamp(state.cameras[i].pan-x*.32,-45,45))
          d.cameras[i].lift=format(clamp(state.cameras[i].lift-y*.32,-45,45))
        },false)
        badge.textContent='机位平移'
      }else if(start){
        edit(d=>{
          const p=d[mode][index]
          if(mode==='paint')p.light=Math.round(clamp(start.light+x*.35,-60,60))
          else if(plane&&!state.lock){
            p.dx=format(clamp(start.dx+x/46,-3,3));p.dy=format(clamp(start.dy+y/46,-3,3))
          }else p.dz=format(clamp(start.dz+x/46,-3,3))
        },false)
        const p=get().state[mode][index]
        badge.textContent=head.label(vertex)+'　'+(mode==='paint'?'明度 '+p.light:(plane?p.dx+' / '+p.dy:p.dz)+' mm')
      }
    }
    el.onpointercancel=()=>edit(d=>Object.assign(d,state),false)
    el.onlostpointercapture=()=>{
      el.onpointermove=el.onpointercancel=el.onlostpointercapture=null
      dragging(false);badge.hidden=true;end(author)
    }
    return true
  }
  function angleChanged(){
    matches=structuredClone(depthViews.get(get().index)?.points??[]);pending=null;marking=false
    if(mode==='lens')redraw()
  }
  function photosChanged(updates){
    for(const i of updates.keys())depthViews.delete(i)
    if(updates.has(get().index))angleChanged()
  }
  return {reset,render,pointer,draw,angleChanged,photosChanged,switchTab}
}
