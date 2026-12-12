const p=require('C:/Users/glito/Desktop/pixels/pixel_canvas.js');
const G={}; const add=(c,x,y)=>{(G[c]??=[]).push([x,y])};
const rect=(c,x1,y1,x2,y2)=>{for(let y=y1;y<=y2;y++)for(let x=x1;x<=x2;x++)add(c,x,y)};
const ell=(c,cx,cy,rx,ry)=>{for(let y=cy-ry;y<=cy+ry;y++)for(let x=cx-rx;x<=cx+rx;x++)if(((x-cx)/rx)**2+((y-cy)/ry)**2<=1)add(c,x,y)};
const poly=(c,pts)=>{for(let y=Math.min(...pts.map(q=>q[1]));y<=Math.max(...pts.map(q=>q[1]));y++){let xs=[];for(let i=0;i<pts.length;i++){const [x1,y1]=pts[i],[x2,y2]=pts[(i+1)%pts.length];if((y1<=y&&y2>y)||(y2<=y&&y1>y))xs.push(x1+(y-y1)*(x2-x1)/(y2-y1));}xs.sort((a,b)=>a-b);for(let i=0;i+1<xs.length;i+=2)for(let x=Math.ceil(xs[i]);x<=Math.floor(xs[i+1]);x++)add(c,x,y)}};
const C={sky:'#172B45',stars:'#F7E9B5',moon:'#F5C96A',ground:'#294B45',soil:'#654638',soil2:'#916047',metal:'#B9C9C7',shade:'#718D91',dark:'#263D4A',light:'#E2E9D6',eye:'#18313A',orange:'#E99A50',leaf:'#79B66B',leaf2:'#B1D47A',flower:'#E7A6B8',white:'#F8F1D8'};
p.new_canvas(96,96,C.sky,'robot_gardener');
ell(C.moon,78,16,8,8); ell(C.sky,82,12,8,8);
for(const [x,y] of [[12,12],[27,20],[45,10],[64,29],[88,38],[9,42],[32,34],[54,17]])add(C.stars,x,y);
poly(C.ground,[[0,65],[14,60],[27,64],[42,58],[58,63],[73,57],[96,63],[96,96],[0,96]]);
poly(C.soil,[[0,78],[18,73],[35,77],[54,70],[74,75],[96,68],[96,96],[0,96]]);
poly(C.soil2,[[0,84],[21,79],[42,83],[64,76],[96,77],[96,96],[0,96]]);
// robot feet, body and head
rect(C.dark,35,68,44,75); rect(C.dark,53,68,62,75);
rect(C.shade,34,73,45,77); rect(C.shade,52,73,63,77);
rect(C.metal,33,43,64,68); rect(C.shade,33,63,64,68);
rect(C.dark,38,48,59,61); rect(C.light,40,49,57,59);
rect(C.orange,45,52,52,58); rect(C.white,47,53,50,55);
rect(C.dark,42,30,59,44); rect(C.metal,39,27,62,43);
rect(C.light,41,29,60,40); rect(C.dark,43,33,47,37); rect(C.dark,54,33,58,37);
rect(C.white,44,33,45,34); rect(C.white,55,33,56,34);
rect(C.orange,49,38,52,40);
rect(C.dark,47,23,54,27); rect(C.orange,49,20,52,23);
// arms
rect(C.dark,28,47,34,62); rect(C.shade,26,49,32,60); rect(C.dark,24,59,31,65);
rect(C.dark,63,47,69,58); rect(C.shade,65,49,71,58); rect(C.dark,68,55,74,61);
// watering can in robot hand
rect(C.metal,70,58,81,66); rect(C.shade,72,60,79,67); rect(C.metal,78,55,83,59);
rect(C.dark,70,64,80,68);
// plant on left
rect(C.leaf,17,69,19,79); poly(C.leaf,[[18,72],[9,65],[8,60],[14,62],[19,68]]); poly(C.leaf2,[[18,70],[23,60],[29,58],[28,65],[20,73]]);
ell(C.flower,12,58,3,3); add(C.white,12,58);
// plant right
rect(C.leaf,84,68,86,79); poly(C.leaf2,[[85,73],[77,67],[77,62],[83,65],[86,70]]); poly(C.leaf,[[85,70],[89,61],[94,60],[93,67],[87,74]]);
ell(C.flower,91,57,3,3); add(C.white,91,57);
// little sprouts and stones
for(const [x,y] of [[5,88],[28,88],[67,88],[91,85]])ell(C.leaf2,x,y,2,1);
ell(C.shade,30,80,3,2); ell(C.shade,74,86,4,2);
for(const [couleur,pixels] of Object.entries(G))p.design_fast([{couleur,pixels}]);
console.log(p.canvas_info()); console.log(p.preview(16,20,64,64)); console.log(p.save_image(undefined,6));