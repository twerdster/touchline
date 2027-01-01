#version 330
uniform mat4 VP;
uniform mat4 transforms[80];
in vec3 pos;
in vec3 normal;
in vec4 mat;
in float bone;
out vec3 wp;
out vec3 wn;
out vec4 surf;
void main(){
    mat4 model = transforms[int(bone)];
    wp=(model*vec4(pos,1)).xyz;
    wn=mat3(model)*normal;
    surf=mat;
    gl_Position=VP*vec4(wp,1.);
}
