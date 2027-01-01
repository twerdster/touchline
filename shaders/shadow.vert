#version 330
uniform mat4 light;
uniform mat4 transforms[80];
in vec3 pos;
in float bone;
void main(){gl_Position=light*transforms[int(bone)]*vec4(pos,1.);}
