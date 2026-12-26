import {readMorph} from './g2.js'

const encode=data=>new TextEncoder().encode(JSON.stringify(data,null,2)+'\n')
const vector=(x=0,y=0,z=0)=>({x:String(x),y:String(y),z:String(z)})

// The browser produces square RGBA8 PNGs. Check the encoded envelope and
// chunk integrity without allocating another 4K uncompressed texture.
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)
  return n
})
export function checkNeckPNG(bytes){
  const check=ok=>{if(!ok)throw Error('头颈叠加贴图必须是有效的透明通道 PNG。')}
  check(bytes instanceof Uint8Array&&bytes.length>=58&&
    [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const size=view.getUint32(16)
  check(size>0&&size<=4096&&view.getUint32(20)===size&&bytes[24]===8&&bytes[25]===6&&
    !bytes[26]&&!bytes[27]&&!bytes[28])
  let data=false
  for(let p=8;;){
    check(p+12<=bytes.length)
    const length=view.getUint32(p),end=p+8+length
    check(end+4<=bytes.length)
    const type=String.fromCharCode(...bytes.subarray(p+4,p+8))
    check(p===8?type==='IHDR'&&length===13:type!=='IHDR')
    let crc=0xffffffff
    for(let i=p+4;i<end;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8)
    check(view.getUint32(end)===(~crc>>>0))
    if(type==='IDAT'&&length)data=true
    if(type==='IEND'){
      check(data&&!length&&end+4===bytes.length)
      return
    }
    p=end+4
  }
}

function atom(id,type,position,rotation,storables){
  return {id,type,on:'true',position,rotation,containerPosition:position,containerRotation:rotation,
    storables:[{id:'control',position,rotation},...storables]}
}

// Scene fields and stock IDs: acidbubbles/vam-director@87def3ac, scenes/Debug.json.
// The camera rig sits on the floor; VaM supplies the viewer's eye height.
function portraitScene([geometry,...appearance]){
  const person=atom('Person','Person',vector(),vector(),[
    {character:'Female 3',...geometry,clothing:[{id:'Tank Top',enabled:'true'},{id:'Shorts',enabled:'true'}]},
    ...appearance
  ])
  const camera={id:'[CameraRig]',type:'VRController',on:'true',position:vector(0,0,0.85),
    rotation:vector(0,180),storables:[]}
  const light=atom('InvisibleLight','InvisibleLight',vector(-0.55,1.92,0.8),vector(20,145),[
    {id:'Light',type:'Spot',intensity:'1.5',range:'4',spotAngle:'80',shadowsOn:'false',renderType:'ForcePixel'}
  ])
  return {useSceneLoadPosition:'true',playerHeightAdjust:'0',monitorCameraRotation:vector(),
    atoms:[camera,person,light]}
}

export function buildPackage({name,vmi,vmb,skin}){
  if(typeof name!=='string'||!/^[\p{L}\p{N}_-][\p{L}\p{N}_ -]{0,63}$/u.test(name)||
    name!==name.trim()||/^(con|nul|aux|prn|com[0-9¹²³]|lpt[0-9¹²³])$/i.test(name))
    throw Error('角色包名称无效。')

  // Check binary integrity and global G2F indices without embedding the mesh.
  // The actual skin and neck lock checks run against the user's base before export.
  readMorph({positions:new Float64Array(21556*3),locked:new Uint8Array(21556)},vmi,vmb)
  const meta=JSON.parse(new TextDecoder().decode(vmi))
  if(meta.id!==name||meta.displayName!==name||meta.region!=='Head')
    throw Error('头部 Morph 与角色包名称不匹配。')

  // Loose files use the VaM-root path. SELF:/ is reserved for VARs.
  const path='Custom/Atom/Person/Morphs/female/Humanoit/'+name
  const geometry={id:'geometry',morphs:[{uid:path+'.vmi',name,value:'1'}]}
  // A plain Morph preset leaves the existing Person's character unchanged.
  const preset={setUnlistedParamsToDefault:'false',storables:[geometry]}
  const textures={}
  if(skin!=null){
    // The baker supplies a browser-encoded JPEG. Check its boundary markers
    // before referencing it in either JSON document.
    const {face,decal}=skin
    if(!(face instanceof Uint8Array)||face.length<12||face[0]!==255||face[1]!==216||
      face[2]!==255||face.at(-2)!==255||face.at(-1)!==217)
      throw Error('缺少有效的面部 JPEG 贴图。')
    // VaM selects the UV set through the character. Match Female 1 in both
    // entry points (d0n/vam_plugin@2724b285, examples/scenes/AI-Buddy.json).
    // Vkit vam/uv.rs maps ears, scalp and neck to torso, not face.
    geometry.character='Female 1'
    const faceDiffuseUrl='Custom/Atom/Person/Textures/Humanoit/'+name+'_FaceD.jpg'
    textures[faceDiffuseUrl]=face
    const slots={id:'textures',faceDiffuseUrl}
    // VaM uses the torso UV for the scalp, ears and neck. Keep the stock
    // torso diffuse under the transparent overlay (Vkit vam/skin.rs).
    if(decal!=null){
      checkNeckPNG(decal)
      slots.torsoDecalUrl='Custom/Atom/Person/Textures/Humanoit/'+name+'_Neck.png'
      textures[slots.torsoDecalUrl]=decal
    }
    preset.storables.push(slots)
  }
  return {
    [path+'.vmi']:vmi,
    [path+'.vmb']:vmb,
    ...textures,
    ['Custom/Atom/Person/Appearance/Preset_'+name+'.vap']:encode(preset),
    ['Saves/scene/Humanoit/'+name+'.json']:encode(portraitScene(preset.storables))
  }
}
