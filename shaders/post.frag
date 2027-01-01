#version 330
uniform sampler2D frame;
uniform sampler2D depth;
uniform float focus;
uniform float aperture;
in vec2 uv;
out vec4 frag;
float zAt(vec2 p) {return 1./(10.-(10.-1./100.)*texture(depth,p).r);}
void main(){
    float z=zAt(uv);
    vec2 texel=1./vec2(textureSize(frame,0));
    vec3 c=texture(frame,uv).rgb;
    float blur=min(8.,aperture*abs(1./z-1./focus));
    if(blur>.57){
        vec3 sum=c;
        float wt=1.;
        for(int i=0;i<18;i++){
            float a=2.399963*float(i);
            vec2 p=uv+vec2(cos(a),sin(a))*sqrt((float(i)+.5)/18.)*blur*texel;
            float w=smoothstep(z*.6,z*.98,zAt(p));
            sum+=texture(frame,p).rgb*w;
            wt+=w;
        }
        c=sum/wt;
    }
    // Fine-scale contact shading at depth discontinuities.
    float occ=0.;
    for(int i=0;i<10;i++){
        float a=2.399963*float(i);
        vec2 offs=vec2(cos(a),sin(a))*texel*float(2+i)*4./z;
        float zd=z-zAt(uv+offs);
        occ+=smoothstep(.005,.06,zd)*(1.-smoothstep(.08,.27,zd));
    }
    c*=1.-.016*occ;
    vec2 tc=uv*2.-1.;
    c*=1.026-.053*dot(tc,tc);
    c=(c-.5)*1.045+.5;
    c=mix(c,vec3(1.)-.15*exp(-max(vec3(0),c-.85)/.15),step(.85,c));
    frag=vec4(clamp(c,0.,1.),1.);
}
