// Only enabled for the private portrait page. A refresh in the same tab
// can recover the last three exports without persisting the input meshes.
import {savePanel} from './save.js'

function encode(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function decode(value,type){
  return new Blob([Uint8Array.from(atob(value),c=>c.charCodeAt(0))],{type})
}

export function recovery(root,key){
  if(!key)return
  root.hidden=false
  root.innerHTML=`
    <p data-note aria-live="polite"></p>
    <div class="vf-row" data-actions hidden>
      <button data-character-zip hidden>上次角色包</button>
      <button data-png>上次三视图</button><button data-metrics>上次报告</button>
      <button data-zip>上次 Morph ZIP</button><button class="vf-end" data-forget>清除副本</button>
    </div>
    <div data-save-panel hidden></div>`
  const $=id=>root.querySelector('[data-'+id+']')
  const panel=savePanel($('save-panel'))
  const note=text=>{$('note').textContent=text}
  const reset=()=>note('拟合完成后会尝试在当前标签页暂存最近一次导出，刷新可恢复，关闭标签页后可能丢失。')
  let saved=null,revision=0
  function show(item){
    saved=item
    $('character-zip').hidden=!item.character
    $('actions').hidden=false
    note('当前标签页已暂存「'+item.name+'」的三视图、报告与 Morph'+(item.character?' 和角色包':'')+'，未写入下载目录。'+new Date(item.time).toLocaleString())
  }
  const storageKey='humanoit.transfer.v1.'+key
  reset()
  try{
    const item=JSON.parse(sessionStorage.getItem(storageKey))
    if(item?.name&&item.png&&item.zip&&item.json)show(item)
  }catch{note('当前浏览器不允许暂存。页面关闭或刷新后将无法恢复本次结果。')}
  $('png').onclick=()=>panel.show(saved.name+'-views.png',decode(saved.png,'image/png'),'image/png')
  $('metrics').onclick=()=>panel.show(saved.name+'-metrics.json',saved.json,'application/json')
  $('zip').onclick=()=>panel.show(saved.name+'-Morph.zip',decode(saved.zip,'application/zip'),'application/zip')
  $('character-zip').onclick=()=>panel.show(saved.name+'-VaM.zip',decode(saved.character,'application/zip'),'application/zip')
  function clear(){
    revision++
    panel.clear()
    saved=null
    $('actions').hidden=true
  }
  $('forget').onclick=()=>{
    try{sessionStorage.removeItem(storageKey);clear();reset()}
    catch{note('浏览器不允许清除暂存，请检查站点存储设置。')}
  }
  async function remember(result,board,zip,character){
    const id=++revision
    panel.clear()
    note('正在当前标签页暂存结果…')
    try{
      const blob=await new Promise(resolve=>board.toBlob(resolve,'image/png'))
      if(!blob?.size)throw Error()
      const item={name:result.name,time:Date.now(),json:JSON.stringify(result.report,null,2),
        png:await encode(blob),zip:await encode(new Blob([zip]))}
      if(character)item.character=await encode(new Blob([character]))
      if(id!==revision)return
      sessionStorage.setItem(storageKey,JSON.stringify(item))
      show(item)
    }catch{
      if(id===revision)note('本次结果未能暂存，请使用结果区的保存按钮。'+(saved?'下方仍是上次副本。':''))
    }
  }
  return {remember,clear}
}
