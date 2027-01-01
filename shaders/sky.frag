#version 330
uniform mat4 invvp;
uniform vec3 eye;
in vec2 uv;
out vec4 frag;
void main(){
    vec4 inf=invvp*vec4(uv*2.-1.,1.,1.);
    vec3 d=normalize(inf.xyz/inf.w-eye);
    vec3 sky=mix(vec3(.94,.96,.965),vec3(.28,.6,.91),sqrt(clamp(d.z*1.5,0.,1.)));
    float sun=max(0.,dot(d,normalize(vec3(-.48,-.55,.82))));
    frag=vec4(sky+vec3(1.,.95,.8)*pow(sun,20.)*.5,1.);
}
