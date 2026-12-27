export async function decode(blob){
  const bitmap=await createImageBitmap(blob)
  try{
    const {width,height}=bitmap
    const canvas=new OffscreenCanvas(width,height)
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(bitmap,0,0)
    const image=ctx.getImageData(0,0,width,height)
    canvas.width=canvas.height=1
    return image
  }finally{bitmap.close()}
}

// glTF baseColorFactor multiplies linear channels, not encoded sRGB values.
export function tint(image,factor){
  if(!factor||factor.every(v=>v===1))return
  const {data}=image
  for(let c=0;c<3;c++){
    const table=Uint8ClampedArray.from({length:256},(_,i)=>{
      const e=i/255,v=factor[c]*(e<=.04045?e/12.92:((e+.055)/1.055)**2.4)
      return 255*(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055)
    })
    for(let j=c;j<data.length;j+=4)data[j]=table[data[j]]
  }
}
