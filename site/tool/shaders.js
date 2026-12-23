// The look of the stage. The scene is lit in high range, then blurred by depth, given glow and
// film color, and frosted under the glass panels.
export const HEAD=`#version 300 es
precision highp float;const float PI=3.14159265,TAU=6.2831853,FY=-16.;const vec3 FOG=vec3(.0048,.0105,.0215);
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+17.;a*=.5;}return s;}
`,
VS=`#version 300 es
in vec3 p,n,t,q;uniform mat4 V,M;uniform float kind,tool,eng;out vec3 P,N,T,Q,L;
void main(){vec3 s=p;float r=length(s.yz);
 if(kind==1.&&r<5.2){float g=mix(r,4.35,smoothstep(tool-.8,tool+.8,s.x));g=mix(5.15,g,smoothstep(-43.5,-42.,s.x));s.yz*=g/r;}      /* no grooves until the tool has passed; a plain chamber at the back */
 vec4 w=M*vec4(s,1.);if(kind==2.&&q.z>0.)w.yz+=normalize(w.yz)*q.z*(1.-smoothstep(eng,eng+1.4,w.x));                               /* a bullet is smooth until it meets the rifling */
 L=s;P=w.xyz;N=mat3(M)*n;T=mat3(M)*t;Q=q;gl_Position=V*w;}`,
FS=HEAD+`in vec3 P,N,T,Q,L;uniform sampler2D H;uniform vec3 E,col,emis;uniform vec4 FL;uniform vec2 scan;uniform vec2 hole;uniform float kind,cut,turn,relief,rough,tool,eng,heat,facet,mir,er,scroll,adv,ox,by,head;out vec4 o;
float strip(vec3 d,float z0,float w,float l,float b){if(d.y<.03)return 0.;vec2 p=d.xz/d.y;return(1.-smoothstep(w-b,w+b,abs(p.y-z0)))*(1.-smoothstep(l-b*3.,l+b*3.,abs(p.x)))*smoothstep(.03,.2,d.y);}
vec3 env(vec3 d,float r){float c=cos(er),s=sin(er);d.yz=mat2(c,s,-s,c)*d.yz;float b=.05+r*.7;
 vec3 k=mix(vec3(.013,.024,.042),vec3(.075,.105,.15),smoothstep(-.4,1.,d.y));
 k+=vec3(1.,.98,.94)*2.1*strip(d,.55,.26,2.6,b)+vec3(.75,.93,1.)*1.5*strip(d,-1.1,.2,3.2,b)+vec3(.6,.8,1.)*.7*strip(d,2.6,.4,2.,b);
 float e=mix(70.,5.,r);k+=vec3(1.,.42,.16)*mix(2.6,.55,r)*pow(max(dot(d,normalize(vec3(-.9,.12,.35))),0.),e)+vec3(.35,.6,1.)*mix(2.,.4,r)*pow(max(dot(d,normalize(vec3(.95,.1,-.35))),0.),e);return k;}
float ggx(vec3 n,vec3 v,vec3 l,float r){float a=max(r*r,.004),h=max(dot(n,normalize(v+l)),0.),d=h*h*(a*a-1.)+1.;return min(a*a/(PI*d*d),40.);}
vec3 ramp(float h){return h<.5?mix(vec3(.03,.1,.28),vec3(.45,.72,1.1),smoothstep(.15,.5,h)):mix(vec3(.45,.72,1.1),vec3(1.7,1.05,.35),smoothstep(.5,.85,h));}
void main(){vec2 ux=clamp(dFdx(Q.xy),-.12,.12),uy=clamp(dFdy(Q.xy),-.12,.12);
 if(cut>0.){float a=mod(Q.z+turn-1.05+PI,TAU)-PI;if(abs(a)<cut*.5)discard;} if(hole.y>0.&&Q.x>=0.&&Q.y>hole.x&&Q.y<hole.y)discard; if(mir>.5&&P.y<FY)discard;
 vec3 v=E-P;float D=length(v),r=rough;v/=D;vec3 n=normalize(N),g=normalize(cross(dFdx(P),dFdy(P))),c=col,x=emis;if(dot(g,v)<0.)g=-g;if(dot(n,v)<0.)n=-n;if(facet>.5||abs(dot(g,n))<.86)n=g;
 float occ=1.;
 if(kind==3.){float b=abs(P.x),s=fract((P.z-scroll)/17.),e=smoothstep(0.,.04,s)*(1.-smoothstep(.96,1.,s)),belt=(1.-smoothstep(83.,84.,b));
  n=normalize(vec3(0.,1.,belt*.35*(smoothstep(.1,0.,s)-smoothstep(.9,1.,s)))+.012*vec3(vn(P.xz*3.)-.5,0.,vn(P.zx*3.)-.5));c=mix(vec3(.02,.028,.03),vec3(.04,.052,.056)*(.25+.75*e),belt);r=mix(.2,.38,belt);
  float z=mod(P.z-adv+17.,34.)-17.,q=step(P.z,adv+17.)*.85*exp(-z*z/70.)*(1.-smoothstep(58.,70.,b));q=max(q,.85*exp(-P.z*P.z/70.)*(1.-smoothstep(58.,70.,abs(P.x-ox))));q=max(q,.7*exp(-((P.x-by)*(P.x-by)*.6+P.z*P.z)/42.));occ=(1.-q)*.6;
  x+=vec3(.95,.66,.27)*(2.6*exp(-pow((b-88.)/.55,2.))+.1*exp(-abs(b-88.)/8.));}
 vec3 tn=normalize(T);float S[8],on=0.,dim=1.;int K=1;S[0]=0.;                                                                          /* the marks are finer than a pixel, so light eight spots in each one */
 if(relief>0.&&Q.x>=0.){on=1.;if(kind==1.)on=(1.-smoothstep(tool-.8,tool+.8,L.x))*smoothstep(-42.5,-41.5,L.x);if(kind==2.)on=smoothstep(eng,eng+1.4,P.x)*(1.-smoothstep(-2.4,-.4,L.x));
  K=8;float s=0.,z=0.;for(int i=0;i<8;i++){vec4 h=textureGrad(H,Q.xy+ux*((float(i)+.5)/8.-.5)+uy*(fract(float(i)*.618+.3)-.5),ux/6.,uy/6.);S[i]=(h.r-.5)*2.*h.g*on*relief;s+=abs(S[i])/8.;z+=h.b/8.;}r=mix(r,r+.08,on);c*=1.-.25*min(s,1.)*on;
  if(kind==2.){float a=atan(P.z,P.y),d=mod(a-scan.x,TAU),w=abs(mod(a-scan.x+PI,TAU)-PI);float hot=on*scan.y*(.15+.85*exp(-d/1.6));x+=hot*ramp(z)*.8;dim=1.-.85*hot;x+=scan.y*vec3(.55,1.05,2.3)*3.*exp(-pow(w*4.5/.11,2.));x+=heat*vec3(1.7,.36,.05)*on*(.2+.8*exp(-(P.x-eng)/5.))*(.35+s*1.3);}}
 if(kind==2.&&Q.x<0.){float w=abs(mod(atan(P.z,P.y)-scan.x+PI,TAU)-PI);x+=scan.y*vec3(.55,1.05,2.3)*1.4*exp(-pow(w*4.5/.11,2.));}
 if(kind==1.&&Q.x<0.&&Q.y>.5){c*=.34;r=.42;}
 if(kind==4.){n=normalize(n+vec3(.1*(vn(vec2(L.x*26.,1.))-.5)+.05*(vn(vec2(L.x*90.,4.))-.5),0.,0.));}                                      /* turning lines on the outside */
 if(kind==8.){float e=min(Q.z,1.-Q.z);c=mix(c,c*.2,Q.y);occ=.5+.5*smoothstep(.15,.6,Q.x);x+=vec3(1.9,1.3,.5)*(1.-smoothstep(.006,.014,e));}      /* the scanned patch, framed */
 vec3 R=reflect(-v,n);
 if(kind==1.&&length(L.yz)<5.2){vec2 d=R.yz;float t=-2.*dot(P.yz,d)/max(dot(d,d),1e-4);vec3 h=vec3(L.x,P.yz)+R*t;float a=abs(mod(atan(h.z,h.y)-1.05+PI,TAU)-PI),k=max(step(.01,cut)*(1.-smoothstep(cut*.5-.14,cut*.5+.14,a)),smoothstep(60.,66.,abs(h.x)));occ=mix(.13,1.,k);
  x+=heat*vec3(3.4,.85,.12)*step(L.x,tool+.5)*exp(-max(tool-L.x,0.)/7.);}
 vec3 k=vec3(0.),l=normalize(vec3(-.45,.85,.6)),f=FL.xyz-P,n0=n;float fd=dot(f,f);f=normalize(f);
 for(int i=0;i<K;i++){n=normalize(n0-tn*S[i]);float nv=clamp(dot(n,v),.02,1.);vec3 F=c+(1.-c)*pow(1.-nv,5.)*(1.-r)*.8;k+=env(reflect(-v,n),r)*F*occ+env(n,1.)*c*.32*occ+occ*max(dot(n,l),0.)*(F*ggx(n,v,l,max(r,.18))*.5+c*.16);
  if(FL.w>0.)k+=FL.w*vec3(1.,.5,.18)*(c*.7+F*ggx(n,v,f,max(r,.3))*.4)*max(dot(n,f),0.)/(1.+fd*.0025);
  if(head>0.)k+=head*(c*.12*nv+F*ggx(n,v,normalize(v+tn*.35),.42)*.35)/(1.+D*D*.006);}
 k=k/float(K)*dim+x;if(mir>.5)k*=exp(-(P.y-FY)*.035);
 k=mix(k,FOG,1.-exp(-pow(max(D-130.,0.)/430.,1.5)));o=vec4(min(k,vec3(60.)),D);}`,
/* light only: burning gas, shock cone, laser sheet, shock ring */
XF=HEAD+`in vec3 P,N,T,Q,L;uniform vec3 E,col;uniform float kind,time,amt;out vec4 o;void main(){vec3 v=normalize(E-P),n=normalize(N);float f=abs(dot(n,v)),k=0.;vec3 c=col;
 if(kind==5.){float a=fbm(vec2(Q.y*9.,L.x*7.-time*5.))*fbm(vec2(Q.y*17.+3.,L.x*15.-time*9.))*4.;k=a*(.35+.65*f)*(.3+Q.x);k*=.62;c=mix(vec3(1.5,.22,.02),vec3(2.6,1.25,.4),clamp(a*.6,0.,1.));}
 if(kind==6.)k=pow(clamp(1.-f,0.,1.),2.5)*pow(clamp(1.-Q.x,0.,1.),1.6)*smoothstep(0.,.06,Q.x);
 if(kind==7.)k=(.35+.65*vn(vec2(P.x*3.,time*3.)))*(.25+.75*Q.x);
 if(kind==9.)k=pow(max(1.-abs(Q.x*2.-1.),0.),2.);
 o=vec4(c*k*amt,kind==5.&&k*amt>.04?distance(E,P):6e4);}`,
/* sparks, flames, smoke and far lights: one square each */
PV=`#version 300 es
in vec4 a,b,c;uniform mat4 V;uniform vec2 pr,res;out vec2 U;out vec4 K;out float Z,Y;flat out vec2 W;void main(){vec2 k=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec4 p=V*vec4(a.xyz,1.);U=k;K=c;Z=p.w;Y=b.w<.5||b.w==1.?99.:a.y+k.y*a.w;W=vec2(b.w,fract(a.w*7.31+b.x*3.7));
 if(b.w<.5){vec4 q=V*vec4(a.xyz-b.xyz,1.);if(p.w<.4||q.w<.4){gl_Position=vec4(9.);return;}vec2 d=(p.xy/p.w-q.xy/q.w)*res;d=length(d)>1e-3?normalize(d):vec2(1.,0.);float w=max(1.1,a.w*pr.y/p.w*res.y*.5);vec4 g=k.x>0.?p:q;g.xy+=vec2(-d.y,d.x)*k.y*w/res*2.*g.w;gl_Position=g;}
 else{p.xy+=k*a.w*pr;gl_Position=p;}}`,
PF=HEAD+`in vec2 U;in vec4 K;in float Z,Y;flat in vec2 W;uniform float time;out vec4 o;void main(){float r=length(U),f;vec3 c=K.rgb;
 if(W.x<.5)f=pow(max(1.-abs(U.y),0.),2.)*(.35+.65*U.x*.5+.32);else if(W.x<1.5)f=exp(-5.*r*r)-.007;
 else{float n=fbm(U*1.7+W.y*40.+vec2(0.,time*.5));f=smoothstep(.0,.55,n*1.5-r*.95+.12*(1.-r))*(1.-smoothstep(.75,1.,r));}
 f=max(f,0.)*K.a*smoothstep(-16.,-9.,Y);if(W.x>2.5){o=vec4(c*f,f);return;}o=vec4(c*f,f>.05?Z:6e4);}`,
FV=`#version 300 es
out vec2 U;void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);U=p*.5+.5;gl_Position=vec4(p,0.,1.);}`,
BG=HEAD+`in vec2 U;uniform vec3 f,s,u;uniform vec2 off;out vec4 o;void main(){vec2 p=U*2.-1.-off;vec3 d=normalize(f+s*p.x+u*p.y);float h=exp(-abs(d.y-.02)*7.);o=vec4(mix(vec3(.0015,.0035,.008),FOG,min(h*1.2,1.))+vec3(.008,.016,.031)*h*(.6+.4*vn(d.xz*5.)),1200.);}`,
COC=`uniform vec2 lens;float coc(float d){return clamp(lens.y*abs(d-lens.x)/max(d,.1),0.,13.);}`,
HF=HEAD+`in vec2 U;uniform sampler2D A;uniform vec2 px;out vec4 o;void main(){o=.25*(texture(A,U+px*vec2(-.5,-.5))+texture(A,U+px*vec2(.5,-.5))+texture(A,U+px*vec2(-.5,.5))+texture(A,U+px*.5));}`,
DF=HEAD+COC+`in vec2 U;uniform sampler2D A;uniform vec2 px;out vec4 o;void main(){vec4 m=texture(A,U);float cs=coc(m.a),t=1.,r=1.2,b=cs;vec3 c=min(m.rgb,30.);for(float a=h1(U*913.)*.6;r<13.;a+=2.39996){vec4 s=texture(A,U+vec2(cos(a),sin(a))*px*r);float q=coc(s.a);if(s.a>m.a)q=min(q,cs*2.);float k=smoothstep(r-.7,r+.7,q);c+=mix(c/t,min(s.rgb,30.),k);b=max(b,k*q);t+=1.;r+=1.2/r;}o=vec4(c/t,b);}`,
BF=HEAD+`in vec2 U;uniform sampler2D A;uniform vec2 px;uniform float th,wd;out vec4 o;void main(){vec3 c=vec3(0.);if(wd>0.){for(int i=-1;i<2;i++)for(int j=-1;j<2;j++)c+=texture(A,U+px*wd*vec2(i,j)).rgb*(i==0?2.:1.)*(j==0?2.:1.)/16.;}else for(int i=0;i<4;i++)c+=.25*min(texture(A,U+px*(vec2(i&1,i>>1)*2.-1.)).rgb,24.);float l=dot(c,vec3(.3,.6,.1));o=vec4(c*(th>0.?smoothstep(th,th*2.6,l):1.),1.);}`,
CF=HEAD+COC+`in vec2 U;uniform sampler2D A,B,G,F;uniform vec2 res;uniform vec4 box[8];uniform float fade,time,blur,kick;out vec4 o;
vec3 film(vec3 c){c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);return pow(c,vec3(1./2.2))*fade;}
void main(){vec2 d=U-.5;vec4 a=texture(A,U);if(kick>0.){a.r=texture(A,U-d*kick*.012).r;a.b=texture(A,U+d*kick*.012).b;}vec4 b=texture(B,U);vec3 c=mix(a.rgb,b.rgb,blur*smoothstep(.5,1.4,max(coc(a.a),b.a*.9)));c=c+texture(G,U).rgb*.085;c*=1.05*(1.-1.1*dot(d,d));c=film(c);
 /* glass: under each panel the scene is frosted, darkened enough for white text, and bent at the rim like the edge of a lens */
 vec2 p=vec2(U.x,1.-U.y)*res;for(int i=0;i<4;i++){vec4 k=box[2*i];float r=box[2*i+1].x;if(k.z<=0.)continue;vec2 q=abs(p-k.xy)-k.zw+r;float s=length(max(q,0.))+min(max(q.x,q.y),0.)-r;c*=1.-.34*exp(-max(s,0.)/16.)*step(0.,s);float w=1.-smoothstep(-.7,.7,s);if(w<=0.)continue;
  vec2 n=sign(p-k.xy)*(min(q.x,q.y)>0.?normalize(q):q.x>q.y?vec2(1.,0.):vec2(0.,1.));float t=clamp(1.+s/26.,0.,1.),e=t*t*t,l=dot(n,vec2(-.45,-.89));vec2 m=vec2(n.x,-n.y)*e/res,v=U-m*46.;
  vec3 g=mix(texture(F,v).rgb,vec3(texture(A,v-m*7.).r,texture(A,v).g,texture(A,v+m*7.).b),e*.75);g=film(g);g=mix(vec3(.045,.075,.125),g/(1.+.9*g),.68)+.018*(1.-U.y);
  g+=vec3(1.,.98,.93)*(smoothstep(-2.4,-.5,s)*(.13+.5*pow(max(l,0.),2.)+.24*pow(max(-l,0.),2.))+e*.05*(1.+l));c=mix(c,g,w);}
 o=vec4(c+(h1(U*vec2(1531.,977.)+fract(time))-.5)*.018,1.);}`;
