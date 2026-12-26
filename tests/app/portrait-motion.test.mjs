import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {motionPath,motionSource} from '../../src/portrait-transfer/person-motion.js'
import {writeMorph} from '../../src/portrait-transfer/g2.js'

test('optional Person script stays local and addresses the same group and region as the VMI exporter',()=>{
  const {vmi}=writeMorph({positions:new Float64Array(3),locked:Uint8Array.of(0)},Float64Array.of(.001,0,0),'Example')
  const {group,region}=JSON.parse(new TextDecoder().decode(vmi))
  assert.equal(motionPath,'Custom/Scripts/Humanoit/PortraitMotion.cs')
  assert.match(motionSource,/class PortraitMotion : MVRScript/)
  assert(motionSource.includes('m.group == "'+group+'"'))
  assert(motionSource.includes('m.region == "'+region+'"'))
  assert.match(motionSource,/containingAtom.type != "Person"/)
  assert.doesNotMatch(motionSource,/System\.(IO|Net|Reflection)|SuperController|FileManager|WebRequest|Process\.Start/)
  assert.match(motionSource,/RegisterAction\(new JSONStorableAction/)
  assert.match(motionSource,/GetStorableByID\("headControl"\)/)
  assert.match(motionSource,/OnDisable\(\) \{ Restore\(\); \}/)
  assert.match(motionSource,/OnDestroy\(\) \{ Restore\(\); \}/)
})

// An opt-in C# exercise for hosts with Mono. The API double below models
// only the values touched by our script. It cannot establish VaM, Unity,
// device tracking or plugin compiler compatibility.
test('Mono compiles the C# script and runs synthetic Person interaction and restore checks',t=>{
  const mono=process.env.MONO||'mono'
  const compile=process.env.MONO_MCS?[mono,process.env.MONO_MCS]:['mcs']
  if(spawnSync(compile[0],[...compile.slice(1),'--version']).error?.code==='ENOENT'||
     spawnSync(mono,['--version']).error?.code==='ENOENT')return t.skip('Optional Mono shell unavailable')
  const dir=mkdtempSync(join(tmpdir(),'humanoit-person-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  for(const [name,source] of Object.entries({'PortraitMotion.cs':motionSource,'Stub.cs':stub,'Exercise.cs':exercise})){
    writeFileSync(join(dir,name),source)
  }
  const run=(file,args)=>{
    const result=spawnSync(file,args,{cwd:dir,encoding:'utf8',timeout:30000})
    assert.equal(result.status,0,result.stderr+result.stdout)
    return result.stdout
  }
  run(compile[0],[...compile.slice(1),'-langversion:6','-out:test.exe','Stub.cs','PortraitMotion.cs','Exercise.cs'])
  assert.match(run(mono,['test.exe']),/^PASS/)
})

const stub=String.raw`using System;
using System.Collections.Generic;
using UnityEngine;
namespace UnityEngine {
public struct Quaternion {
 public float yaw;
 public static float Angle(Quaternion x,Quaternion y){return Math.Abs(x.yaw-y.yaw);}
 public static Quaternion Euler(float x,float y,float z){return new Quaternion{yaw=y};}
 public static Quaternion operator *(Quaternion a, Quaternion b){return Euler(0f,a.yaw+b.yaw,0f);}
}
public static class Mathf {
 public static float Abs(float x){return Math.Abs(x);}
 public static float Clamp(float x,float a,float b){return x<a?a:x>b?b:x;}
 public static float Clamp01(float x){return Clamp(x,0,1);}
 public static float Lerp(float a,float b,float x){return a+(b-a)*Clamp01(x);}
 public static float SmoothStep(float a,float b,float x){x=Clamp01(x);return a+(b-a)*x*x*(3-2*x);}
 public static float Min(float x,float y){return Math.Min(x,y);}
}
public static class Time { public static float deltaTime=.01f; }
public class Transform { public Quaternion rotation=Quaternion.Euler(0,42,0); }
}
public class DAZMorphBank {public List<DAZMorph> morphs=new List<DAZMorph>();}
public class DAZCharacterSelector {
 public enum Gender{Female,Male};
 public Gender gender=Gender.Female;
 public DAZMorphBank morphBank1=new DAZMorphBank();
}
public class DAZMorph {
 public bool isPoseControl,disable;
 public JSONStorableFloat jsonFloat=new JSONStorableFloat();
 public float min=0,max=1;
 public string displayName,group,region;
 public DAZMorph(string name,bool pose,float value=0){displayName=name;group=pose?"Expressions":"Humanoit";region="Head";isPoseControl=pose;jsonFloat.val=value;}
}
public class JSONStorableFloat { public float val; }
public class JSONStorableString { public string val; public JSONStorableString(string name,string v){val=v;} }
public class JSONStorableAction {
 public string name; public Action callback;
 public JSONStorableAction(string n,Action a){name=n;callback=a;}
}
public class UIElement {
 public float height;
 public UIElement button {get{return this;}}
 public UIElement onClick {get{return this;}}
 public Action callback;
 public void AddListener(Action a){callback=a;}
}
public class FreeControllerV3 {
 public enum RotationState{On,Off,Comply}
 public RotationState currentRotationState=RotationState.On;
 public Transform control=new Transform();
 public bool possessed,startedPossess,isGrabbing;
}
public class Atom {
 public string type="Person";
 public DAZCharacterSelector selector=new DAZCharacterSelector();
 public FreeControllerV3 head=new FreeControllerV3();
 public T GetComponentInChildren<T>() where T:class{return selector as T;}
 public object GetStorableByID(string s){return s=="headControl"?head:null;}
}
public class MVRScript {
 public bool isActiveAndEnabled=true;
 public Atom containingAtom=new Atom();
 public JSONStorableString displayed;
 public Dictionary<string,Action> actions=new Dictionary<string,Action>();
 public Dictionary<string,UIElement> buttons=new Dictionary<string,UIElement>();
 public UIElement CreateTextField(JSONStorableString s){displayed=s;return new UIElement();}
 public UIElement CreateButton(string label,bool rightSide){var b=new UIElement();buttons.Add(label,b);return b;}
 public void RegisterAction(JSONStorableAction a){actions.Add(a.name,a.callback);}
 public virtual void Init(){}
}
`

const exercise=String.raw`using System;
using System.Collections.Generic;
using UnityEngine;
public class MotionTests {
 static void Assert(bool b,string s){if(!b)throw new Exception(s);}
 static void Tick(PortraitMotion m,int frames){for(int i=0;i<frames;++i)m.Update();}
 static void Near(float a,float b,string s){Assert(Math.Abs(a-b)<.0001,s+" "+a+" != "+b);}
 public static void Main(){
  var wrong=new PortraitMotion();
  wrong.containingAtom.type="Cube";wrong.Init();Assert(wrong.actions.Count==0,"wrong atom");
  var m=new PortraitMotion(); var person=m.containingAtom.selector;
  var bank=person.morphBank1.morphs;
  var h=m.containingAtom.head;
  var wrongGroup=new DAZMorph("PortraitHead",false,.5f){group="Third-party"};
  bank.Add(wrongGroup);
  m.Init();
  Assert(m.displayed.val.Contains("No Humanoit"),"wrong group");
  Assert(m.buttons.Count==9 && m.actions.Count==9,"all actions registered");
  var portrait=new DAZMorph("PortraitHead",false,.28f);
  var secondary=new DAZMorph("Second",false,0f);
  var smile=new DAZMorph("Smile",true,.05f);
  var mouth=new DAZMorph("Mouth Open",true,.02f);
  var blink=new DAZMorph("Eyes Closed",true,.01f);
  bank.Add(secondary);bank.Add(portrait);
  m.buttons["Scan"].callback();
  Assert(m.displayed.val.Contains("Head: PortraitHead"),"prefer active");
  m.actions["Blink"]();Tick(m,5);Assert(m.displayed.val.Contains("Blink unavailable"),"missing blink");
  m.actions["Next Portrait"]();Assert(m.displayed.val.Contains("Head: Second"),"next");
  m.actions["Next Portrait"]();Assert(m.displayed.val.Contains("Head: PortraitHead"),"wrap");
  bank.Add(smile);bank.Add(mouth);bank.Add(blink);
  m.buttons["Play Test"].callback();
  Tick(m,70); Near(portrait.jsonFloat.val,1f,"apply");Near(blink.jsonFloat.val,1,"blink");
  Tick(m,80);Near(smile.jsonFloat.val,.35f,"smile");
  Tick(m,120);Near(mouth.jsonFloat.val,.3f,"mouth");
  Tick(m,110);Near(h.control.rotation.yaw,50,"left");
  Tick(m,100);Near(h.control.rotation.yaw,34,"right");
  Tick(m,100);Near(h.control.rotation.yaw,42,"turn restored");
  Near(portrait.jsonFloat.val,.28f,"portrait restored"); Near(blink.jsonFloat.val,.01f,"blink restored");
  Near(smile.jsonFloat.val,.05f,"smile restored");Near(mouth.jsonFloat.val,.02f,"mouth restored");
  Near(wrongGroup.jsonFloat.val,.5f,"unrelated untouched"); Near(secondary.jsonFloat.val,0,"second untouched");
  m.actions["Preview 0-50-100"](); Tick(m,50);Near(portrait.jsonFloat.val,0,"preview min");
  Tick(m,70);Near(portrait.jsonFloat.val,.5f,"preview half");Tick(m,100);Near(portrait.jsonFloat.val,1,"preview max");
  m.actions["Stop and Restore"]();Near(portrait.jsonFloat.val,.28f,"explicit stop");
  m.actions["Smile"]();Tick(m,60);m.OnDisable();Near(smile.jsonFloat.val,.05f,"disable");
  m.actions["Turn Head"]();Tick(m,50);m.OnDestroy();Near(h.control.rotation.yaw,42,"destroy");
  m.actions["Smile"]();Tick(m,30);smile.jsonFloat.val=.55f;Tick(m,100);Near(smile.jsonFloat.val,.55f,"yield manual morph");
  m.actions["Turn Head"]();Tick(m,50);h.isGrabbing=true;h.control.rotation=Quaternion.Euler(0,27,0);Tick(m,100);
  Near(h.control.rotation.yaw,27,"do not steal grab");
  h.isGrabbing=false;h.possessed=true;m.actions["Turn Head"]();Tick(m,50);Near(h.control.rotation.yaw,27,"do not steal possession");
  h.possessed=false;h.currentRotationState=FreeControllerV3.RotationState.Off;
  m.actions["Turn Head"]();Tick(m,50);Near(h.control.rotation.yaw,27,"off remains off");
  bank.Remove(blink);var l=new DAZMorph("Eyes Closed Left",true,.025f);var r=new DAZMorph("Eyes Closed Right",true,.035f);bank.Add(l);bank.Add(r);
  m.actions["Blink"]();Tick(m,20);Near(l.jsonFloat.val,1,"left lid");Near(r.jsonFloat.val,1,"right lid");
  Tick(m,30);Near(l.jsonFloat.val,.025f,"left restore");Near(r.jsonFloat.val,.035f,"right restore");
  m.actions["Smile"]();Tick(m,60);person.morphBank1=new DAZMorphBank();Tick(m,2);Near(smile.jsonFloat.val,.55f,"person changed");
  Console.WriteLine("PASS synthetic VaM API, person scope, 9 actions and buttons, expressions, controller handoff, cancellation, unload and restore");
 }
}
`
