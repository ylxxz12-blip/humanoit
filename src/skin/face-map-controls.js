export function faceMapControls(attachments){
  const fields=[]
  for(const channel of ['Normal','Roughness']){
    const slot='mapFace'+channel
    if(attachments?.[slot])fields.push({id:slot+'Weight',label:channel+' map weight',
      min:0,max:100,unit:'%',step:1,default:100})
  }
  fields.push({id:'mapFaceDetail',label:'Skin detail over maps',min:0,max:100,unit:'%',step:1,default:0})
  return fields
}
