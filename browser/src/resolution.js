// Measure the actual display cadence, including GPU and compositor stalls.
// Ignore time spent away from the tab. Don't let a single long frame or
// a 30 Hz display drive the render resolution down indefinitely.
export class RenderBudget {
  constructor(){
    this.scale=1;
    this.frames=this.time=this.stable=0;
  }
  sample(dt){
    if(!(dt>0&&dt<=.1))return this.scale;
    this.frames++;
    this.time+=dt;
    if(this.time<1.5)return this.scale;
    const fps=this.frames/this.time;
    this.frames=this.time=0;
    this.stable=fps>58.5?this.stable+1:0;
    // Only use the emergency floor on very slow devices. At ordinary
    // frame rates keep at least one physical pixel per CSS pixel at DPR 1.32.
    if(fps<55){
      const floor=fps<29?.625:.78125;
      if(this.scale>floor)this.scale=Math.max(floor,this.scale-.109375);
    }else if(this.stable>=3){
      this.scale=Math.min(1,this.scale+.109375);
      this.stable=0;
    }
    return this.scale;
  }
}
