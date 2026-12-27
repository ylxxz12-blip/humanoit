import {unzlibSync} from 'fflate'

const abs=Math.abs

// Shared PNG path avoids browser colour management or JPEG differences between
// headless baking and the interactive editor. The optical atlas uses alpha as data, never as pixel coverage.
export function readPNG(bytes,{rgba=false}={}){
  const fail=()=>{throw Error('请使用非交错 8 位 RGB / RGBA PNG 贴图和融合参考图。')}
  if(!bytes||bytes.length<45)fail()
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  if(data.getUint32(0)!==0x89504e47||data.getUint32(4)!==0x0d0a1a0a||bytes[24]!==8||
    ![2,6].includes(bytes[25])||bytes[28]!==0)fail()
  const width=data.getUint32(16),height=data.getUint32(20),channels=bytes[25]===6?4:3
  if(!width||!height||width>8192||height>8192||width*height>24e6)fail()
  const stride=width*channels,raw=new Uint8Array(bytes.length)
  let n=0
  for(let i=8;i+12<=bytes.length;){
    const size=data.getUint32(i)
    if(i+12+size>bytes.length)fail()
    if(data.getUint32(i+4)===0x49444154){
      raw.set(bytes.subarray(i+8,i+8+size),n);n+=size
    }
    i+=size+12
  }
  const expected=height*(stride+1),rows=unzlibSync(raw.subarray(0,n),{out:new Uint8Array(expected)})
  if(rows.length!==expected)fail()
  if(rgba&&channels!==4)fail()
  const pixels=new Uint8Array(width*height*(rgba?4:3))
  for(let y=0,k=0;y<height;y++){
    const i=y*(stride+1),filter=rows[i]
    if(filter>4)fail()
    for(let j=0;j<stride;j++){
      const p=i+j+1,a=j>=channels?rows[p-channels]:0,b=y?rows[p-stride-1]:0,c=y&&j>=channels?rows[p-stride-1-channels]:0
      if(filter===1)rows[p]+=a
      if(filter===2)rows[p]+=b
      if(filter===3)rows[p]+=(a+b)>>1
      if(filter===4){
        const pa=abs(b-c),pb=abs(a-c),pc=abs(a+b-2*c)
        rows[p]+=pa<=pb&&pa<=pc?a:pb<=pc?b:c
      }
      if(rgba||channels===3||j%4!==3)pixels[k++]=rows[p]
      else if(rows[p]!==255)throw Error('仅支持不透明的皮肤底色图和融合参考图。')
    }
  }
  return {pixels,width,height}
}
