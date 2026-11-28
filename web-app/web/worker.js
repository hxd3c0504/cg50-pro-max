
importScripts("./wasm_exec.js");
let running=false,paused=false,width=0,height=0,lastFrame=0;
let lastGeneration=-1,lastError="",loops=0,lastLoop=0;
let scheduled=false,timer=null,ticket=0,inputEpoch=0;
let frameRequested=true;
let inputSpeed=5000000,busyWork=0,busyMillis=0,batch=50000;

// Wall-time budget for idle cycles only. Busy execution is not globally capped.
const CLOCK_HZ=15000000;
const MAX_CATCHUP_MS=50;
let clockAt=performance.now(),cycleBudget=0;
let coreBusy=false;
function resetClockBudget(){
 clockAt=performance.now();
 cycleBudget=0;
 coreBusy=false;
}
function accrueClockBudget(now){
 const elapsed=Math.max(0,now-clockAt);
 clockAt=now;
 cycleBudget=Math.min(
  CLOCK_HZ*MAX_CATCHUP_MS/1000,
  cycleBudget+CLOCK_HZ*Math.min(elapsed,MAX_CATCHUP_MS)/1000
 );
}

const held=new Map();
// Queued typing needs the full keyboard scan interval. Guided taps are
// acknowledged one at a time and can use the shorter isolated-tap interval.
let tapScanSpeed=0, scanSpeed=0;
function updateScanSpeed(){
 const speed=held.size||!tapScanSpeed?inputSpeed:tapScanSpeed;
 if(speed!==scanSpeed){
  check(cg50SetInputSpeed(speed));
  scanSpeed=speed;
 }
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function check(x){if(x&&x.error)throw Error(x.error);return x;}

function cancelScheduled(){
 ticket++;scheduled=false;
 if(timer!==null)clearTimeout(timer);
 timer=null;
}
function fail(error){
 lastError=String(error);running=false;cancelScheduled();
 postMessage({type:"fault",error:lastError});
}
const ready=(async()=>{
 const go=new Go();
 const r=await fetch("./cg50.wasm");
 if(!r.ok)throw Error("Core download failed");
 const {instance}=await WebAssembly.instantiate(
  await r.arrayBuffer(),go.importObject);
 go.run(instance).then(()=>fail("Emulator runtime exited"),fail);
 for(let i=0;i<1000&&!self.cg50CoreReady;i++)await sleep(10);
 if(!self.cg50CoreReady)throw Error("Core startup timed out");
})();
const dispatch=new MessageChannel();
dispatch.port1.onmessage=({data})=>wake(data);
function wake(id){
 if(id!==ticket||!scheduled)return;
 scheduled=false;timer=null;loop();
}
function schedule(delay=0){
 if(!running||paused||scheduled)return;
 scheduled=true;const id=++ticket;
 if(delay>0)timer=setTimeout(()=>wake(id),delay);
 else dispatch.port2.postMessage(id);
}
function release(){
 held.clear();cg50ReleaseKeys();
}
function requestFrame(){
 frameRequested=true;
}
function frame(force=false,stats=null){
 const now=performance.now();
 if(!force&&now-lastFrame<1000/60)return;
 const s=stats||check(cg50Stats());
 if(!force&&!frameRequested&&
    s.generation===lastGeneration&&now-lastFrame<1000)return;
 const pixels=check(cg50Frame());
 lastFrame=now;lastGeneration=s.generation;frameRequested=false;
 postMessage({type:"frame",width,height,pixels},[pixels.buffer]);
}
function loop(){
 if(!running||paused)return;
 try{
  const start=performance.now();
  for(const [token,v]of held){
   if(start-v.time>1800){
    held.delete(token);
    if(![...held.values()].some(x=>x.key===v.key))
     cg50NamedHold(v.key,false);
   }
  }
  accrueClockBudget(start);
  const before=check(cg50Stats());
  let previous=before,calls=0;
  while(performance.now()-start<8&&calls<24){
   // Idle cycles are wall-time paced; executed instructions remain accelerated.
   if(!coreBusy&&cycleBudget<1)break;
   const amount=coreBusy?batch:Math.min(batch,Math.floor(cycleBudget));
   const at=performance.now();
   const fault=cg50Step(amount);
   if(fault)throw Error(fault);
   const spent=Math.max(.1,performance.now()-at);
   const current=check(cg50Stats());
   const advanced=Math.max(0,current.cycles-previous.cycles);
   const executed=Math.max(0,Math.min(
    advanced,current.executed-previous.executed
   ));
   // A busy-to-idle transition may create bounded debt, repaid before more idle work.
   cycleBudget-=advanced-executed;
   coreBusy=advanced>0&&executed/advanced>.75;
   previous=current;
   if(amount===batch)
    batch=Math.max(5000,Math.min(200000,Math.round(batch*2/spent)));
   calls++;
  }
  const after=check(cg50Stats());
  const now=performance.now();
  loops++;lastLoop=now;
  frame(false,after);
  const cycles=after.cycles-before.cycles;
  const executed=after.executed-before.executed;
  if(cycles>0&&executed/cycles>.75){
   busyWork+=executed;busyMillis+=now-start;
   if(busyMillis>=120){
    inputSpeed=Math.max(100000,Math.min(150000000,
     Math.round(busyWork*1000/busyMillis*.85)));
    updateScanSpeed();
    postMessage({type:"input-speed",value:inputSpeed});
    busyWork=0;busyMillis=0;
   }
  }
  // Short waits retain input responsiveness without advancing idle time early.
  schedule(coreBusy||cycleBudget>=1?0:4);
 }catch(error){fail(error);}
}
// The tutorial advances its pointer on acknowledgement. A queued OS tap is held
// for three keyboard scans, followed by a three-scan release interval.
async function settlePracticeTap(before){
 let previous=before,scans=0,idleSamples=0;
 const deadline=performance.now()+12000;
 while(running&&!lastError&&performance.now()<deadline){
  await sleep(8);
  const now=check(cg50Stats());
  const cycles=now.cycles-previous.cycles;
  if(cycles>0){
   scans+=cycles*33/scanSpeed;
   const idleRatio=1-(now.executed-previous.executed)/cycles;
   idleSamples=scans>=7&&idleRatio>0.25?idleSamples+1:0;
   if(idleSamples>=2)return;
  }
  previous=now;
 }
 if(lastError||scans<7)throw Error(lastError||'Practice keypad did not settle');
}

function requireRunning(){
 if(lastError)throw Error(lastError);
 if(!running)throw Error("Calculator is not running");
}
let chain=Promise.resolve();
onmessage=({data:m})=>{
 chain=chain.then(async()=>{
  await ready;
  let result=true;
  if(m.action==="boot"){
   if(width)throw Error("Already started");
   const size=check(cg50Boot(
    new Uint8Array(m.flash),new Uint8Array(m.state),Date.now()/1000));
   width=size.width;height=size.height;
   check(cg50SetSpeed(CLOCK_HZ));
   resetClockBudget();
   const cached=Number(m.inputSpeed);
   inputSpeed=Number.isFinite(cached)&&cached>=100000&&cached<=150000000
    ?cached:5000000;
   updateScanSpeed();
   inputEpoch=Number.isSafeInteger(m.epoch)?m.epoch:0;
   paused=m.visible===false;running=true;requestFrame();
   frame(true);
   if(!paused)schedule();
   result=size;
  }else if(m.action==="visibility"){
   cancelScheduled();
   paused=!m.visible;
   resetClockBudget();
   if(Number.isSafeInteger(m.epoch))inputEpoch=m.epoch;
   release();busyWork=0;busyMillis=0;batch=50000;
   requestFrame();
   if(!paused&&running&&!lastError){frame(true);schedule();}
   result={running,paused,error:lastError||null};
  }else{
   requireRunning();
   if(m.action==="practiceKey"){
    const before=check(cg50Stats());
    tapScanSpeed=Math.min(inputSpeed,5000000);updateScanSpeed();
    if(!cg50Tap(m.key))throw Error("Unknown key: "+m.key);
    requestFrame();schedule();
    await settlePracticeTap(before);
    frame(true);
   }else if(m.action==="key"||m.action==="hold"){
    if(paused||(Number.isSafeInteger(m.epoch)&&m.epoch!==inputEpoch))
     throw Error("Input belongs to an inactive page");
    tapScanSpeed=m.action==="key"?CLOCK_HZ:0;updateScanSpeed();
    if(m.action==="key"){
     if(!cg50Tap(m.key))throw Error("Unknown key: "+m.key);
    }else if(m.down){
     const previous=held.get(m.token);
     if(previous?.key===m.key){
      // Renew the existing hold without generating another press edge.
      previous.time=performance.now();
     }else{
      const alreadyHeld=[...held.values()].some(x=>x.key===m.key);
      // Validate and press the new key before replacing the old record.
      if(!alreadyHeld&&!cg50NamedHold(m.key,true))
       throw Error("Unknown key: "+m.key);
      held.set(m.token,{key:m.key,time:performance.now()});
      if(previous&&![...held.values()].some(x=>x.key===previous.key))
       cg50NamedHold(previous.key,false);
     }
    }else{
     const v=held.get(m.token);
     // Ignore a late release belonging to a different, earlier key.
     if(v&&(m.key==null||m.key===v.key)){
      held.delete(m.token);
      if(![...held.values()].some(x=>x.key===v.key))
       cg50NamedHold(v.key,false);
     }
    }
    requestFrame();schedule();
   }else if(m.action==="release"){
    release();
   }else if(m.action==="save"){
    result=check(cg50Save());
   }else if(m.action==="load"){
    release();
    result=check(cg50Restore(new Uint8Array(m.state),Date.now()/1000));
    resetClockBudget();busyWork=0;busyMillis=0;batch=50000;
    lastGeneration=-1;requestFrame();
    if(!paused){frame(true);schedule();}
   }else throw Error("Unknown request");
  }
  postMessage({id:m.id,result});
 }).catch(error=>postMessage({id:m.id,error:String(error)}));
 return chain;
};
