// The pass model is shared by the training harness and both teams. Coordinates
// are in the ball frame, with x along the proposed pass. Lists contain the
// projected position and velocity of the receiver and each defender.
const {min,max,hypot,exp}=Math;
export function passFeatures(range,speed,drag,receiver,defenders,run){
 const eta=2*range/(speed+Math.sqrt(max(.04,speed*speed-2*drag*range)));
 let lane=3,finish=3,first=4;
 for(const [x,y,u,v] of defenders){
   const k=max(0,min(1,x/range)),t=k*eta;
   lane=min(lane,hypot(x+u*min(t,.28)-k*range,y+v*min(t,.28))-run*max(0,t-.26));
   finish=min(finish,hypot(range-x-u*.24,y+v*.24)-run*max(0,eta-.26));
   first=min(first,hypot(x,y));
 }
 const [x,y,u,v]=receiver;
 const error=hypot(range-x-u*min(eta,.36),y+v*min(eta,.36))-run*max(0,eta-.35);
 return [1,min(2,lane),min(2,finish),error,eta,first/4,(speed-drag*eta)/4,range/7];
}
export const chance=(w,x)=>1/(1+exp(-w.reduce((s,a,i)=>s+a*x[i],0)));
