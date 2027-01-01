#version 330
uniform mat4 VP;
uniform int kind;
uniform vec3 low[5];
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
    // The native replay may seek backwards. Form a pocket directly from the
    // measured ball position, with the same contact envelope as the web net.
    if(kind==6){
        vec3 ball=low[4];
        vec3 b=abs(ball);
        if(wp.x*ball.x>0. && b.x>=7.5 && b.x<9.19 && b.y<1.57 && ball.z<1.92){
            vec3 p=abs(wp);
            bool rear=p.x>8.345;
            bool wall=!rear && p.y>1.495;
            vec3 dir=rear?vec3(sign(wp.x),0,0):wall?vec3(0,sign(wp.y),0):vec3(0,0,1);
            float plane=rear?8.35:wall?1.5:1.85;
            float load=clamp(dot(ball,dir)+.11-plane,0.,.78);
            vec3 tangent=(wp-ball)*(vec3(1)-abs(dir));
            float d=max(0.,1.-dot(tangent,tangent)/(.058+.36*load));
            float rim=rear?1.5-p.y:min(p.x-7.5,8.35-p.x);
            rim=min(rim,rear||wall?min(wp.z-.021,1.85-wp.z):1.5-p.y);
            wp+=dir*(load*d*d*smoothstep(.008,.085,rim));
        }
    }
    wn=mat3(model)*normal;
    surf=mat;
    gl_Position=VP*vec4(wp,1.);
}
