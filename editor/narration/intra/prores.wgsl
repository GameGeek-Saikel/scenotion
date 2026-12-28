// Progressive 4:2:2 with four macroblocks per slice, in plane scan order.
const dcBias = 1024.0;
const minLevel = 4.0;
const slices = 2040u;
const lengths = blocks;
const starts = lengths+3u*slices;
const quants = starts+3u*slices;
const picture = 156u;
const payload = picture+8u+2u*slices;

fn vlc(book:u32, value:u32, p:u32, write:bool)->u32 {
  let rice = book>>5;
  let exp = (book>>2)&7;
  let limit = 1+(book&3);
  let boundary = limit<<rice;
  var code=0u;
  var n=0u;
  if (value<boundary) {
    code = (1u<<rice) | (value&((1u<<rice)-1));
    n = 1+rice+(value>>rice);
  } else {
    code = value-boundary+(1u<<exp);
    n = limit+1+2*(31-countLeadingZeros(code))-exp;
  }
  if (write) { put(p,n,code); }
  return n;
}

fn signedCode(v:i32)->u32 {
  return u32((v*2)^(v>>31u));
}

fn blockIndex(s:u32,c:u32,i:u32)->u32 {
  if (c==0) { return s*32+i/2*4+i%2; }
  return s*32+i*4+1+c;
}

fn plane(id:u32,q:u32,pos:u32,write:bool)->u32 {
  let s = id/3;
  let c = id%3;
  let count = select(8u,16u,c==0);
  var p=pos;
  var dc=0i;
  var negative=false;
  var book=5u;
  var end=0u;
  for(var i=0u;i<count;i++) {
    let b=blockIndex(s,c,i);
    end=max(end,tmp[b]);
    let next=i32(round(coeff[b*64]/f32(q)));
    let delta=next-dc;
    let code=signedCode(select(delta,-delta,negative));
    p+=vlc(select(lut[256+book],184u,i==0),code,p,write);
    if(i!=0) {
      negative=delta<0;
      book=min(code,6u);
    }
    dc=next;
  }
  var run=0u;
  var priorRun=4u;
  var priorLevel=2u;
  for(var j=1u;j<=end;j++) {
    for(var i=0u;i<count;i++) {
      let v=coeff[blockIndex(s,c,i)*64+j];
      let level=u32(abs(v)/f32(q));
      if (level==0) { run++; continue; }
      p+=vlc(lut[263+priorRun],run,p,write);
      p+=vlc(lut[279+priorLevel],level-1,p,write);
      if (write) { put(p,1,select(0u,1u,v<0)); }
      p++;
      priorLevel=min(level,9u);
      priorRun=min(run,15u);
      run=0;
    }
  }
  return (p-pos+7)/8;
}

@compute @workgroup_size(64)
fn estimate(@builtin(global_invocation_id) id:vec3u) {
  if (id.x<3*slices) { tmp[lengths+id.x]=plane(id.x,4,0,false); }
}

@compute @workgroup_size(64)
fn adjust(@builtin(global_invocation_id) id:vec3u) {
  let s=id.x;
  if(s>=slices) { return; }
  let i=lengths+3*s;
  let n=tmp[i]+tmp[i+1]+tmp[i+2];
  var q=4u;
  if(n>100) {
    q=min(128u,(n+24)/25);
    for (var c=0u;c<3;c++) { tmp[i+c]=plane(s*3+c,q,0,false); }
  }
  tmp[quants+s]=q;
}

@compute @workgroup_size(1)
fn offsets() {
  var next=payload;
  for(var s=0u;s<slices;s++) {
    let i=s*3;
    let y=tmp[lengths+i];
    let u=tmp[lengths+i+1];
    let v=tmp[lengths+i+2];
    let size=6+y+u+v;
    put((picture+8+s*2)*8,16,size);
    put(next*8,16,0x3000u|tmp[quants+s]);
    put((next+2)*8,16,y);
    put((next+4)*8,16,u);
    tmp[starts+i]=(next+6)*8;
    tmp[starts+i+1]=(next+6+y)*8;
    tmp[starts+i+2]=(next+6+y+u)*8;
    next+=size;
  }
  atomicStore(&stream[0],next);
}

@compute @workgroup_size(64)
fn encode(@builtin(global_invocation_id) id:vec3u) {
  if(id.x<3*slices) {
    let n=plane(id.x,tmp[quants+id.x/3],tmp[starts+id.x],true);
  }
}
