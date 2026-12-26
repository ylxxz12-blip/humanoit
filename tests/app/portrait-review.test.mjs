import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {reviewPath,reviewSource} from '../../src/portrait-transfer/portrait-review.js'

test('review requires a direct click and writes only a private combined PNG',()=>{
  assert.equal(reviewPath,'Custom/Scripts/Humanoit/PortraitReview.cs')
  assert.match(reviewSource,/class PortraitReview : MVRScript/)
  assert.match(reviewSource,/CreateButton\("Save three views", true\).button.onClick.AddListener\(Capture\)/)
  assert.equal(reviewSource.match(/CreateButton\(/g).length,1)
  assert.equal(reviewSource.match(/FileManagerSecure.WriteAllBytes\(/g).length,1)
  assert.doesNotMatch(reviewSource,/System\.(IO|Net|Reflection)|WebRequest|Process\.Start|RegisterAction|Update\(|StartCoroutine/)
})

// The double verifies framing math, guards and cleanup without an installation,
// a real image or a real filesystem write. It cannot validate VaM rendering.
test('Mono exercises desktop review, rejected scenes, camera restoration and failed captures',t=>{
  const mono=process.env.MONO||'mono'
  const compile=process.env.MONO_MCS?[mono,process.env.MONO_MCS]:['mcs']
  if(spawnSync(compile[0],[...compile.slice(1),'--version']).error?.code==='ENOENT'||
     spawnSync(mono,['--version']).error?.code==='ENOENT')return t.skip('Optional Mono shell unavailable')
  const dir=mkdtempSync(join(tmpdir(),'humanoit-review-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  writeFileSync(join(dir,'PortraitReview.cs'),reviewSource)
  writeFileSync(join(dir,'Exercise.cs'),exercise)
  const run=(file,args)=>{
    const result=spawnSync(file,args,{cwd:dir,encoding:'utf8',timeout:30000})
    assert.equal(result.status,0,result.stderr+result.stdout)
    return result.stdout
  }
  run(compile[0],[...compile.slice(1),'-langversion:6','-out:'+join(dir,'test.exe'),join(dir,'Exercise.cs'),join(dir,'PortraitReview.cs')])
  assert.match(run(mono,[join(dir,'test.exe')]),/^PASS/)
})

const exercise=String.raw`using System;
using System.Collections.Generic;
using UnityEngine;
using MVR.FileManagementSecure;

namespace UnityEngine {
 public struct Vector3 {
  public float x,y,z;
  public Vector3(float a,float b,float c){x=a;y=b;z=c;}
  public static Vector3 operator +(Vector3 a,Vector3 b){return new Vector3(a.x+b.x,a.y+b.y,a.z+b.z);}
  public static Vector3 operator -(Vector3 a){return a * -1f;}
  public static Vector3 operator -(Vector3 a,Vector3 b){return a + (-b);}
  public static Vector3 operator *(Vector3 a,float b){return new Vector3(a.x*b,a.y*b,a.z*b);}
  public static float Distance(Vector3 a,Vector3 b){
   Vector3 d=a-b;return (float)Math.Sqrt(d.x*d.x+d.y*d.y+d.z*d.z);
  }
 }
 public struct Quaternion {
  public float angle;
  public static Quaternion AngleAxis(float a,Vector3 up){return new Quaternion{angle=a};}
  public static Quaternion LookRotation(Vector3 dir,Vector3 up){return new Quaternion{angle=999f};}
  public static Vector3 operator *(Quaternion q,Vector3 v){
   double a=q.angle*Math.PI/180;return new Vector3((float)Math.Sin(a),0,(float)Math.Cos(a));
  }
 }
 public class Transform {
  public Vector3 position,up=new Vector3(0,1,0),forward=new Vector3(0,0,1);
  public Quaternion rotation;
  public Transform Find(string s){return s=="rescale2"?this:null;}
  public DAZBone[] bones;
  public T[] GetComponentsInChildren<T>() where T:class{return bones as T[];}
 }
 public static class Mathf { public static float Abs(float f){return Math.Abs(f);} }
 public class Camera {
  public Transform transform=new Transform{position=new Vector3(0,5,0),rotation=new Quaternion{angle=13}};
  public float fieldOfView=58,aspect=1.8f;
  public bool orthographic,stereoEnabled;
  public RenderTexture targetTexture;
  public int failAt=0;
  public List<Vector3> frames=new List<Vector3>();
  public void ResetAspect(){aspect=1.4f;}
  public void Render(){
   if(fieldOfView!=17 || aspect!=1 || targetTexture==null)throw new Exception("invalid projection");
   frames.Add(transform.position);
   if(frames.Count==failAt)throw new Exception("camera failure");
  }
 }
 public class RenderTexture {
  public static int allocated;
  public static RenderTexture active;
  public RenderTexture(int w,int h,int depth){allocated++;}
  public void Release(){allocated--;}
 }
 public class Object {public static void Destroy(object o){}}
 public struct Rect {public Rect(int x,int y,int w,int h){}}
 public enum TextureFormat{RGB24}
 public class Texture2D {
  int next;
  public Texture2D(int w,int h,TextureFormat format,bool mip){
   if(w!=3072||h!=1024)throw new Exception("bad sheet");
  }
  public void ReadPixels(Rect r,int x,int y){
   if(x!=next || y!=0 || RenderTexture.active==null)throw new Exception("bad panel");
   next+=1024;
  }
  public void Apply(){}
  public byte[] EncodeToPNG(){return next==3072?new byte[]{137,80,78,71}:null;}
 }
}
namespace MVR.FileManagementSecure {
 public static class FileManagerSecure {
  public static bool collision,missing;
  public static string written;
  public static bool FileExists(string p){return p.EndsWith(".png")?collision:!missing;}
  public static void CreateDirectory(string f){}
  public static void WriteAllBytes(string path,byte[] data){written=path;}
 }
}
public class DAZBone {
 public string name;
 public Transform transform;
 public DAZBone(string n,float x){name=n;transform=new Transform{position=new Vector3(x,1.6f,0)};}
}
public class DAZMorph {
 public bool isPoseControl,disable;
 public string group="Humanoit",region="Head",displayName="Test";
 public JSONStorableFloat jsonFloat=new JSONStorableFloat();
}
public class DAZCharacterSelector {
 public enum Gender{Female,Male}
 public Gender gender;
 public DAZMorphBank morphBank1=new DAZMorphBank();
}
public class DAZMorphBank {public List<DAZMorph> morphs=new List<DAZMorph>{new DAZMorph()};}
public class JSONStorableFloat {public float val=1;}
public class JSONStorableString {public string val;public JSONStorableString(string id,string s){val=s;}}
public class Json : Dictionary<string,Json> {
 public string Value;
 public bool AsBool=true;
 public List<Json> AsArray;
 public Json GetJSON(bool a,bool b,bool c){return this;}
}
public class Atom {
 public string type="Person";
 public Transform transform=new Transform{bones=new DAZBone[]{new DAZBone("head",0),new DAZBone("lEye",-.032f),new DAZBone("rEye",.032f)}};
 public DAZCharacterSelector selector=new DAZCharacterSelector();
 public T GetComponentInChildren<T>() where T:class{return selector as T;}
 public Json geometry=new Json{
  {"character",new Json{Value="Female 1"}},
  {"clothing",new Json{AsArray=new List<Json>{
   new Json{{"id",new Json{Value="Tank Top"}},{"enabled",new Json()}},
   new Json{{"id",new Json{Value="Shorts"}},{"enabled",new Json()}}
  }}}
 };
 public Json textures=new Json{{"faceDiffuseUrl",new Json{Value="Custom/Atom/Person/Textures/Humanoit/Test_FaceD.jpg"}}};
 public Json GetStorableByID(string id){return id=="geometry"?geometry:id=="textures"?textures:null;}
}
public class UIElement {
 public float height;
 public UIElement button {get{return this;}}
 public UIElement onClick {get{return this;}}
 public Action callback;
 public void AddListener(Action a){callback=a;}
}
public class MVRScript {
 public Atom containingAtom=new Atom();
 public bool isActiveAndEnabled=true;
 public JSONStorableString state;
 public UIElement button;
 public UIElement CreateTextField(JSONStorableString s){state=s;return new UIElement();}
 public UIElement CreateButton(string caption,bool side){return button=new UIElement();}
 public virtual void Init(){}
}
public class SuperController {
 public static SuperController singleton;
 public bool isLoading,isOpenVR,isOVR;
 public Camera MonitorCenterCamera=new Camera();
}
public static class ReviewTest {
 static void Check(bool b,string why){if(!b)throw new Exception(why);}
 static void Try(Action<Atom,SuperController> edit,int count,bool success){
  var sc=SuperController.singleton=new SuperController();
  var cam=sc.MonitorCenterCamera;
  var old=RenderTexture.active=cam.targetTexture=new RenderTexture(1,1,24);
  var plugin=new PortraitReview();
  FileManagerSecure.written=null;
  FileManagerSecure.missing=FileManagerSecure.collision=false;
  edit(plugin.containingAtom,sc);
  plugin.Init();
  Check(cam.frames.Count==0&&FileManagerSecure.written==null,"unexpected automatic capture");
  plugin.button.callback();
  Check(cam.frames.Count==count,"unexpected render count "+cam.frames.Count+" "+plugin.state.val);
  Check(cam.targetTexture==old&&RenderTexture.active==old&&RenderTexture.allocated==1,"render target leak");
  old.Release();
  Check(cam.aspect==1.8f&&cam.fieldOfView==58&&cam.transform.position.y==5&&cam.transform.rotation.angle==13,"restore");
  string path=FileManagerSecure.written;
  if(!success){Check(path==null&&plugin.state.val.Contains("failed"),"unexpected save");return;}
  Check(path.StartsWith("Saves/PluginData/Humanoit/Portrait-")&&path.EndsWith(".png"),"path");
  for(int i=0;i<3;i++){
   double a=Math.PI*i/4;
   var expected=new Vector3(1.1f*(float)Math.Sin(a),1.561f,1.1f*(float)Math.Cos(a)-.06f);
   Check(Vector3.Distance(cam.frames[i],expected)<.0001f,"framing");
  }
 }
 public static void Main(){
  Try((a,s)=>{},3,true);
  Try((a,s)=>s.isLoading=true,0,false);
  Try((a,s)=>s.isOpenVR=true,0,false);
  Try((a,s)=>a.geometry["character"].Value="Female 3",0,false);
  Try((a,s)=>a.geometry["clothing"].AsArray[0]["enabled"].AsBool=false,0,false);
  Try((a,s)=>a.textures["faceDiffuseUrl"].Value="Other.jpg",0,false);
  Try((a,s)=>FileManagerSecure.missing=true,0,false);
  Try((a,s)=>a.selector.morphBank1.morphs[0].jsonFloat.val=.5f,0,false);
  Try((a,s)=>a.selector.morphBank1.morphs.Add(new DAZMorph()),0,false);
  Try((a,s)=>a.transform.bones[1].name="other",0,false);
  Try((a,s)=>s.MonitorCenterCamera.failAt=2,2,false);
  Try((a,s)=>FileManagerSecure.collision=true,3,false);
  Console.WriteLine("PASS");
 }
}
`
