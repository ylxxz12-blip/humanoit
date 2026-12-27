import {createElement,ScanFace,FolderOpen,Undo2,Redo2,RotateCcw,FileDown,FileUp,Download,Save,
  Layers,Camera,ImagePlus,Scan,ZoomIn,ZoomOut,X,Focus,
  LockKeyhole,FlipHorizontal2,PanelLeft,MoveHorizontal,SlidersHorizontal} from 'lucide'
import {angles,regions} from '../portrait/retouch/shape.js'

const icons={ScanFace,FolderOpen,Undo2,Redo2,RotateCcw,FileDown,FileUp,Download,Save,
  Layers,Camera,ImagePlus,Scan,ZoomIn,ZoomOut,X,Focus,
  LockKeyhole,FlipHorizontal2,PanelLeft,MoveHorizontal,SlidersHorizontal}
export function mountPanel(root){
  root.innerHTML=`
  <header>
    <h1><i data-icon="ScanFace"></i>面部精修</h1>
    <span id="name">Humanoit</span>
    <button id="open" title="导入头模 GLB 或精修工程 ZIP"><i data-icon="FolderOpen"></i>打开</button>
    <div class="spacer"></div>
    <div class="actions" hidden>
      <button id="load" title="载入与此模型匹配的 JSON 参数"><i data-icon="FileUp"></i>载入参数</button>
      <button id="params" title="只保存参数 JSON，可交给脚本修改"><i data-icon="FileDown"></i>导出参数</button>
      <button id="project" title="保存模型、参数和已加载的参考照片"><i data-icon="Save"></i>保存工程</button>
      <button id="export" class="accent" title="导出带当前修改的 GLB，不包含参考照"><i data-icon="Download"></i>导出 GLB</button>
    </div>
    <button id="close" aria-label="关闭面部精修" title="关闭"><i data-icon="X"></i></button>
  </header>
  <input hidden type="file" id="file" accept=".glb,.zip">
  <input hidden type="file" id="json" accept=".json">
  <input hidden type="file" id="images" multiple accept="image/png,image/jpeg">
  <section id="empty">
    <div class="drop">
      <i data-icon="ScanFace"></i>
      <h2>打开要精修的头模</h2>
      <p>把 GNM 头模 GLB 或精修工程 ZIP 拖到这里</p>
      <button id="browse" class="accent"><i data-icon="FolderOpen"></i>选择文件</button>
      <small>在浏览器本地处理，照片和模型不会上传</small>
    </div>
  </section>
  <div id="work" hidden>
    <main>
      <nav>
        <button id="undo" title="撤销 Ctrl+Z" aria-label="撤销"><i data-icon="Undo2"></i></button>
        <button id="redo" title="重做 Ctrl+Shift+Z" aria-label="重做"><i data-icon="Redo2"></i></button>
        <b class="rule"></b>
        <button id="pair" title="切换单栏或双栏"><i data-icon="PanelLeft"></i>对照</button>
        <button id="pins" title="显示可拖动的五官控制点"><i data-icon="Focus"></i>控制点</button>
        <button id="hair" title="显示头发"><i data-icon="Layers"></i>头发</button>
        <div class="spacer"></div>
        <div class="seg"><button id="white">白模</button><button id="color">贴图</button></div>
      </nav>
      <div id="panes">
        <section id="left">
          <div class="paneHead">
            <div class="seg"><button id="photo">参考图</button><button id="before">修改前</button></div>
            <button id="photos" title="单张替换当前参考图，批量按 01 至 08 文件名前缀导入"><i data-icon="ImagePlus"></i>选图</button>
          </div>
          <div class="view"><div id="baseline" class="square"><img id="reference" alt="机位参考图"></div></div>
        </section>
        <section id="right">
          <div class="paneHead">
            <strong><b class="live"></b>当前模型</strong>
            <div class="zoom">
              <button id="less" aria-label="缩小"><i data-icon="ZoomOut"></i></button>
              <button id="resetZoom" title="恢复当前机位">100%</button>
              <button id="more" aria-label="放大"><i data-icon="ZoomIn"></i></button>
            </div>
          </div>
          <div class="view"><div id="model" class="square">
            <div id="markers"></div><span id="badge" hidden></span>
          </div></div>
        </section>
      </div>
      <div class="hint"><i data-icon="MoveHorizontal"></i> 横拖五官调深度，向右增加　·　按住 Alt 拖动旋转　·　滚轮缩放</div>
      <div class="stagebar">
        <strong id="angle"></strong><small id="mode"></small>
        <div class="spacer"></div>
        <button id="match" title="仅本次切换到该参考图的表情">载入对应表情</button>
        <button id="batch"><i data-icon="Camera"></i>八角度渲染</button>
      </div>
      <div id="angles"></div>
    </main>
    <aside>
      <div class="head"><strong><i data-icon="SlidersHorizontal"></i>形体调整</strong><button id="reset"><i data-icon="RotateCcw"></i>全部归零</button></div>
      <div class="guards">
        <label title="沿正面相机视线调整深度，关闭后沿表面法线移动，眼窝和口唇整体前后移动"><i data-icon="LockKeyhole"></i>锁定正面<input id="lock" type="checkbox" role="switch"></label>
        <label title="重新开启会将当前侧的参数同步到另一侧"><i data-icon="FlipHorizontal2"></i>左右对称<input id="mirror" type="checkbox" role="switch"></label>
        <div class="seg" id="sides" hidden><button id="l">角色左侧</button><button id="r">角色右侧</button></div>
      </div>
      <div id="fields"></div>
      <section class="expression">
        <label for="pose">表情</label><select id="pose" aria-label="表情"></select>
        <label for="strength">强度</label><div><input id="strength" type="range" min="0" max="100" step="1"><output id="percent"></output></div>
      </section>
    </aside>
  </div>
  <footer><span id="status" role="status"></span><span id="counts"></span></footer>
  <div class="veil" hidden><span></span><progress></progress></div>
  <dialog id="ask"><h2></h2><p></p><div></div></dialog>`
  const $=selector=>root.querySelector(selector)
  const fields=[]
  for(const [title,ids] of [['鼻部',['noseTip','bridge','ala']],['眉眼',['brow','eyeDepth','underEye','temple']],['脸型',['malar','cheek','mouthDepth','jaw','chin']]]){
    const heading=document.createElement('h3')
    heading.textContent=title
    $('#fields').append(heading)
    for(const id of ids){
      const region=regions.find(x=>x.id===id)
      const row=document.createElement('div')
      row.className='field'
      row.dataset.region=id
      row.innerHTML=`<label for="v-${id}">${region.label}</label>
        <input id="v-${id}" type="range" min="-1" max="1" step=".01">
        <input type="number" aria-label="${region.label}毫米" min="-1" max="1" step=".01">
        <button title="${region.label}归零" aria-label="${region.label}归零"><i data-icon="RotateCcw"></i></button>`
      $('#fields').append(row)
      fields.push({region,row,slider:row.children[1],number:row.children[2],reset:row.children[3]})
    }
  }
  const stops=angles.map((label,i)=>{
    const b=document.createElement('button')
    b.innerHTML=`<span>0${i+1}</span><b>${label}</b>`
    $('#angles').append(b)
    return b
  })
  for(const el of root.querySelectorAll('[data-icon]')){
    el.replaceWith(createElement(icons[el.dataset.icon],{width:16,height:16,'aria-hidden':'true','stroke-width':1.7}))
  }
  return {$,fields,stops}
}
