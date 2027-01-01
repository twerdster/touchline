#version 330
out vec2 uv;
void main(){
    vec2 coord = vec2((gl_VertexID<<1)&2, gl_VertexID&2);
    uv=coord;
    gl_Position=vec4(coord*2.-1.,1.,1.);
}
