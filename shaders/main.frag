#version 330
in vec3 wp;
in vec3 wn;
in vec4 surf;
uniform mat4 light;
uniform int kind;
uniform sampler2DShadow shadow;
uniform vec3 eye;
uniform vec3 low[5];
out vec4 frag;
const vec3 L=vec3(-.43725,-.501,.7472);
const vec3 sky=vec3(.88,.923,.96);
float sat(float v){return clamp(v,0.,1.);}
float hash(vec2 p){
    vec3 v=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    v+=dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
}
float noise(vec2 p){
    vec2 i=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
           mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float paint(vec2 p){
    p=abs(p);
    float c=length(p);
    float pen=length(p-vec2(6.49,0));
    float line=min(min(abs(c-1.04),p.x),abs(c-.064)+.008);
    line=min(line,abs(max(p.x-7.5,p.y-5.1)));
    line=min(line,min(max(abs(p.x-6.14),p.y-2.21),max(abs(p.y-2.21),6.14-p.x)));
    if(p.x<6.14)line=min(line,abs(pen-.68));
    line=min(line,pen-.045);
    line=min(line,abs(length(p-vec2(7.5,5.1))-.265));
    float w=clamp(fwidth(line)*.62,.0008,.09);
    return (1.-smoothstep(.021-w,.021+w,line))*(1.-smoothstep(.019,.023+w,max(p.x-7.5,p.y-5.1)));
}
float sunlight(vec3 n) {
    vec3 p=(light*vec4(wp+n*.0022,1.)).xyz*.5+.5;
    p.z-=.000055+.00014*(1.-sat(dot(n,L)));
    if(max(abs(p.x-.5),abs(p.y-.5))>.498||p.z>1.||p.z<0.) return 1.;
    vec2 dx=vec2(1.05)/vec2(textureSize(shadow,0));
    float s=0.;
    const vec2 offsets[8]=vec2[](vec2(-1.1,.5),vec2(.6,1.3),vec2(.24,-.35),vec2(-.56,-1.2),vec2(.65,-1.53),vec2(-1.56,-.6),vec2(1.45,.19),vec2(-.35,1.57));
    for(int i=0;i<8;i++)s+=texture(shadow,vec3(p.xy+dx*offsets[i],p.z));
    return mix(s*.125,1.,smoothstep(.414,.497,max(abs(p.x-.5),abs(p.y-.5))));
}
vec3 environment(vec3 r){
    vec3 c=mix(vec3(.12,.15,.115),vec3(.027,.044,.048),smoothstep(-.49,.03,r.z));
    c=mix(c,vec3(.77,.89,1.)*(1.-max(0.,r.z)*.72),smoothstep(.065,.165,r.z));
    c+=smoothstep(.97,1.,dot(r,normalize(vec3(0,-1,.5))))*.87;
    c+=smoothstep(.97,1.,dot(r,normalize(vec3(.75,.35,.3))))*.5;
    return c;
}
void main(){
    // Keep the southern camera lane clear on wide shots. The trees still
    // cast their normal shadows and remain visible from the reverse angle.
    if((kind==5||kind==7) && eye.y < -6. && wp.y < -5.9)discard;
    vec3 n=normalize(wn), v=normalize(eye-wp);
    if(dot(v,n)<0.)n=-n;
    vec3 base=surf.rgb;
    float rough=surf.w;
    float ao=1.;
    float dist=length(eye-wp);
    float shade=sunlight(n);
    if(kind==1){
        vec2 p=wp.xy;
        float stripe=smoothstep(-.18,.18,sin(3.14159*(p.x+.5)));
        float macro=noise(p*1.42)*.45+noise(p*5.4)*.3+noise(p*23.)*.25;
        float small=noise(p*vec2(555,184)+vec2(68.*p.y,0.));
        float speckle=mix(small,hash(floor(p*340.)),.41);
        base=mix(vec3(.19,.449,.227),vec3(.285,.535,.255),.13+stripe*.43+.34*macro);
        float filterWidth=length(fwidth(p));
        base+=(macro-.5)*vec3(.21,.175,.097)+(speckle-.5)*vec3(.24,.245,.17)*mix(1.,.34,smoothstep(.002,.012,filterWidth));
        base+=vec3(.03,.021,.001)*noise(p*64.);
        base=mix(base,vec3(.952,.982,.918)*(.85+.18*small),paint(p)*.94);
        for(int i=0;i<5;i++){
            vec3 rel=wp-low[i];
            float size=i==4?.125:.184;
            ao*=1.-.655*exp(-dot(rel.xy,rel.xy)/(size*size)-max(0.,-rel.z-.058)*6.);
        }
        ao*=.76+.24*smoothstep(.0,.23,min(abs(abs(p.y)-5.39),max(1.5-abs(p.y),abs(abs(p.x)-7.79))));
        rough=.93;
    }else if(kind==2){
        float u=abs(n.y)>.45?wp.x:wp.y;
        vec2 p=vec2(u,wp.z);
        float g=noise(p*vec2(2.1,63.))*0.75+noise(p*vec2(6.,245.))*.25;
        base*=.87+.24*g;
    }else if(kind==3){
        ao=.83+.17*(n.z*.5+.5);
    }else if(kind==4) {
        ao=.9+.1*sat(wp.z*10.);
    }
    vec3 c=pow(max(base,vec3(.0)),vec3(2.2));
    float direct=max(0.,dot(n,L));
    float hemi=n.z*.5+.5;
    vec3 ambient=mix(vec3(.315,.375,.265),vec3(.52,.603,.717),hemi);
    vec3 lighting=ambient*ao+vec3(1.06,.953,.787)*direct*shade;
    vec3 rgb=c*lighting;
    if(rough<.85){
        vec3 R=reflect(-v,n), H=normalize(v+L);
        float shine=pow(sat(dot(n,H)),mix(600.,9.,pow(rough,.68)));
        float fre=pow(1.-sat(dot(n,v)),4.);
        float metal=(1.-smoothstep(.25,.48,rough))*.4;
        vec3 F0=mix(vec3(.043),c,metal);
        vec3 F=mix(F0,vec3(.62),fre);
        float gloss=1.-rough;
        rgb+=gloss*gloss*(F*environment(R)*1.28+shade*shine*(.45+F*3.6));
        if(rough<.1)rgb+=environment(R)*(.068+fre*.12);
    }
    if(kind==5)rgb+=.084*base*(1.-direct)*shade;
    rgb=pow(max(rgb,vec3(0.)),vec3(1./2.2));
    rgb=mix(rgb,sky,1.-exp(-.022*max(0.,dist-8.)));
    frag=vec4(rgb,1.);
}
