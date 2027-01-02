import sprite from './audio/match.mp3';

// Five separately recorded impacts, a sideline reaction, then quiet stands.
// The asset ships inline for the offline player as well. Decode in the
// background, with playback unlocked only from the Sound button.
const bytes=Uint8Array.from(atob(sprite.split(',')[1]),c=>c.charCodeAt(0));
export class MatchSound{
  constructor(){
    this.lastHit=-Infinity;this.index=0;
    this.ready=this.decode().catch(()=>null);
  }
  async decode(){
    const Context=window.OfflineAudioContext||window.webkitOfflineAudioContext;
    return new Context(1,1,24000).decodeAudioData(bytes.slice().buffer);
  }
  async unlock(){
    this.ctx??=new (window.AudioContext||window.webkitAudioContext)();
    const c=this.ctx;
    await c.resume();
    if(this.main)return;
    this.data=await this.ready||await c.decodeAudioData(bytes.slice().buffer);
    this.main=c.createGain();this.main.gain.value=0;
    this.filter=c.createBiquadFilter();this.filter.type='lowpass';
    this.main.connect(this.filter).connect(c.destination);
    this.bed=c.createGain();this.bed.gain.value=0;this.bed.connect(this.main);
    const room=c.createBufferSource();
    room.buffer=this.data;room.loop=true;room.loopStart=10.6;room.loopEnd=13.87;
    room.connect(this.bed);room.start(0,10.6);
  }
  mix(on,playing,moon){
    this.enabled=on&&playing;
    if(!this.main)return;
    const t=this.ctx.currentTime;
    this.main.gain.setTargetAtTime(this.enabled?(moon?.63:.83):0,t,.035);
    this.filter.frequency.setTargetAtTime(moon?2050:12500,t,.045);
    this.bed.gain.setTargetAtTime(moon?0:.075,t,.12);
  }
  play(offset,duration,volume,rate=1,pan=0){
    if(!this.enabled||!this.data||this.ctx.state!=='running')return;
    const c=this.ctx,src=c.createBufferSource(),gain=c.createGain();
    src.buffer=this.data;src.playbackRate.value=rate;gain.gain.value=volume;
    src.connect(gain);
    if(c.createStereoPanner){
      const p=c.createStereoPanner();p.pan.value=Math.max(-.77,Math.min(.77,pan));
      gain.connect(p).connect(this.main);
    }else gain.connect(this.main);
    src.start(0,offset,duration);
  }
  cheer(){this.play(2.7,7.89,1.05,.99)}
  hit(f,prev,diff){
    if(!this.enabled||diff<.94||!this.ctx)return;
    const t=this.ctx.currentTime;
    if(t-this.lastHit<(diff>3?.135:.23))return;
    const x=f.xyz[427],y=f.xyz[428],z=f.xyz[429];
    const turf=z<.17&&prev.ball[2]<-.7&&Math.abs(f.ball[2]-prev.ball[2])>.8*diff;
    const boards=Math.abs(y)>4.92||Math.abs(x)>7.32;
    const k=turf?1:boards?4:[0,2,3][this.index%3];
    const rate=(turf?.83:boards?.76:1.02)+.048*Math.sin(++this.index*2.4)-.013*Math.min(8,diff);
    const gain=Math.min(.87,.075+.093*diff)*(turf?.59:1);
    this.play(k*.54,.535,gain,rate,x/10);
    this.lastHit=t;
  }
}
