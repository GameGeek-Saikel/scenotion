// VC-3 CID 1274. Count complete code lengths before allocating any bit ranges.
const dcBias = 0.0;
const minLevel = 1.0;
const variants = 16u;
const frameWords = 47104u;
const rowBase = 17u*blocks;
const startBase = rowBase+68u;
const dcTable = 256u;
const runTable = 268u;
const acTable = 332u;

fn quant(i:u32)->u32 {
  return lut[acTable+2048+i];
}

fn dcCode(b:u32)->vec2u {
  let uv = (b&2u)!=0;
  let distance = select(select(3u,1u,b%2==1),4u,uv);
  var previous = 1024i;
  if (b%960 >= distance) { previous = i32(round(coeff[(b-distance)*64])); }
  let diff = i32(round(coeff[b*64]))-previous;
  let n = 32-countLeadingZeros(u32(abs(diff)));
  let prefix = lut[dcTable+n];
  let suffix = u32(diff-select(0i,1i,diff<0)) & ((1u<<n)-1);
  return vec2u((prefix>>24)+n,((prefix&65535u)<<n)|suffix);
}

fn block(b:u32, q:u32, pos:u32, write:bool)->u32 {
  var p = pos;
  if (b%8==0) {
    if (write) { put(p,12,q*2); }
    p+=12;
  }
  let dc = dcCode(b);
  if (write) { put(p,dc.x,dc.y); }
  p += dc.x;
  var run = 0u;
  let end = tmp[b];
  for (var i=1u;i<=end;i++) {
    let v = coeff[b*64+i];
    let level = min(u32(abs(v)/f32(q)),1023u);
    if (level==0) { run++; continue; }
    let ac = lut[acTable+2*level+select(0u,1u,run>0)];
    if (write) {
      let sign = select(0u,1u,v<0) << select(0u,4u,level>64);
      put(p,ac>>24,(ac&0xffffffu)|sign);
    }
    p += ac>>24;
    if (run>0) {
      let r = lut[runTable+run];
      if (write) { put(p,r>>24,r&65535u); }
      p+=r>>24;
      run=0;
    }
  }
  let eob = lut[acTable];
  if (write) { put(p,eob>>24,eob&65535u); }
  return p+(eob>>24)-pos;
}

// Adjacent pictures often share a quantizer. Validate it and the next finer
// setting on the current frame. A scene change expands the search on the GPU.
const previousQ = startBase + blocks;
fn countBits(b:u32, i:u32) {
  let n = block(b,quant(i),0,false);
  tmp[(1+i)*blocks+b] = n;
  atomicAdd(&totals[256*i+b%256],n);
}

@compute @workgroup_size(64)
fn predict(@builtin(global_invocation_id) id:vec3u) {
  let prev = tmp[previousQ];
  if (id.y<=prev) { countBits(id.x,prev-id.y); }
}

@compute @workgroup_size(64)
fn measure(@builtin(global_invocation_id) id:vec3u) {
  let prev = tmp[previousQ];
  let best = variants-atomicLoad(&totals[4096]);
  if (best==prev || id.y==prev || id.y+1==prev) { return; }
  countBits(id.x,id.y);
}

@compute @workgroup_size(16)
fn choose(@builtin(local_invocation_index) i:u32) {
  var bits=0u;
  for (var j=0u;j<256;j++) { bits+=atomicLoad(&totals[256*i+j]); }
  // Budget the 640-byte header, a trailer and word alignment for 68 rows.
  if (bits>0 && bits<=(frameWords-161-68)*32) { atomicMax(&totals[4096],variants-i); }
}

var<workgroup> sizes: array<u32,128>;
@compute @workgroup_size(128)
fn layoutRows(@builtin(workgroup_id) g:vec3u,@builtin(local_invocation_index) x:u32) {
  let b = g.x*960+x*8;
  let cost = (1+variants-max(1u,atomicLoad(&totals[4096])))*blocks+b;
  var n=0u;
  if (x<120) {
    for(var k=0u;k<8;k++) { n+=tmp[cost+k]; }
  }
  sizes[x]=n;
  for(var stride=1u;stride<128;stride*=2) {
    workgroupBarrier();
    let add = select(0u,sizes[max(x,stride)-stride],x>=stride);
    workgroupBarrier();
    sizes[x]+=add;
  }
  workgroupBarrier();
  if (x==119) { tmp[rowBase+g.x]=(sizes[x]+31)/32; }
  if (x<120) {
    var p=sizes[x]-n;
    for(var k=0u;k<8;k++) { tmp[startBase+b+k]=p; p+=tmp[cost+k]; }
  }
}

@compute @workgroup_size(1)
fn offsets() {
  tmp[previousQ]=min(variants-1,variants-atomicLoad(&totals[4096]));
  var off=0u;
  for(var r=0u;r<68;r++) {
    atomicStore(&stream[92+r],off*4);
    off+=tmp[rowBase+r];
  }
  if (off<=frameWords-161 && atomicLoad(&totals[4096])!=0) {
    atomicStore(&stream[frameWords-1],0x600dc0deu);
  }
}

@compute @workgroup_size(64)
fn encode(@builtin(global_invocation_id) id:vec3u) {
  if (atomicLoad(&totals[4096])==0) { return; }
  let b=id.x;
  let p=5120 + 8*atomicLoad(&stream[92+b/960]) + tmp[startBase+b];
  let written=block(b,quant(variants-atomicLoad(&totals[4096])),p,true);
}
