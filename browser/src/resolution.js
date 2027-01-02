// Measure the actual display cadence, including GPU and compositor stalls.
// Ignore time spent away from the tab. Don't let a single long frame or
// a 30 Hz display drive the render resolution down indefinitely.
export class RenderBudget {
  constructor(){
    this.scale=1;
    this.slow=false;this.work=0;this.last=null;
    this.frames=this.time=this.stable=0;
  }
  sample(dt,clock,speed=1){
    if(!(dt>0&&dt<=.1))return this.scale;
    // Rendering can stay at 60 Hz while the worker delivers far fewer
    // physics updates. Include its progress, normalized for slow motion.
    const delta=(clock-this.last)/speed;
    this.work+=this.last!=null&&delta>=0&&delta<.5?delta:dt;
    this.last=clock;
    this.frames++;
    this.time+=dt;
    if(this.time<1.5)return this.scale;
    const fps=this.frames/this.time;
    const rate=this.work/this.time;
    this.slow=rate<.88||(this.slow&&rate<.965);
    this.work=this.frames=this.time=0;
    this.stable=!this.slow&&fps>58.5?this.stable+1:0;
    // Only use the emergency floor on very slow devices. At ordinary
    // frame rates keep at least one physical pixel per CSS pixel at DPR 1.32.
    if(fps<55||this.slow){
      const floor=fps<29?.625:.78125;
      if(this.scale>floor)this.scale=Math.max(floor,this.scale-.109375);
    }else if(this.stable>=3){
      this.scale=Math.min(1,this.scale+.109375);
      this.stable=0;
    }
    return this.scale;
  }
}

// Ease through the last two available samples when a physical roll-out
// takes longer than a display interval. This only interpolates states the
// worker has already solved. Never invent a future contact or delay input.
export function playbackTime(now,limit,dt,speed){
  const available=(limit-now)/speed;
  if(available<=.002)return limit;
  const pace=available>.09?1.12:1;
  const advance=Math.min(dt*pace,available*(1-Math.exp(-dt/.030)));
  return Math.min(limit,Math.max(now+advance*speed,limit-.12*speed));
}
