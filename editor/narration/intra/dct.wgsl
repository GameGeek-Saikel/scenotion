// 1920 x 1080, 120 x 68 macroblocks. Extend the last row at the picture boundary.
// Block order per macroblock is Y0 Y1 U0 V0 Y2 Y3 U1 V1.
@group(0) @binding(0) var src: texture_external;
@group(0) @binding(1) var<storage, read_write> coeff: array<f32>;
@group(0) @binding(2) var<storage, read_write> tmp: array<u32>;
@group(0) @binding(3) var<storage, read_write> totals: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> stream: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read> lut: array<u32>;

const blocks = 65280u;
var<workgroup> tile: array<f32,64>;
var<workgroup> transposed: array<f32,64>;
var<workgroup> last: atomic<u32>;

fn basis(freq:u32, x:u32) -> f32 {
  return bitcast<f32>(lut[freq*8+x]);
}

@compute @workgroup_size(64)
fn transform(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) k:u32) {
  let b = group.x;
  let mb = b/8;
  let uv = (b&2u)!=0;
  let x = k%8;
  let y = k/8;
  let col = (mb%120)*16+select(x+(b%2)*8,x*2,uv);
  let row = min(1079u,(mb/120)*16+(b/4%2)*8+y);
  let a = textureLoad(src,vec2u(col,row)).rgb;
  let weights = vec3f(0.2126,0.7152,0.0722);
  var sample = 16.0 + 219.0*dot(a,weights);
  if (uv) {
    let rgb = (a+textureLoad(src,vec2u(col+1,row)).rgb)*0.5;
    let luma = dot(rgb,weights);
    sample = 128.0 + select((rgb.b-luma)*(112.0/0.9278),(rgb.r-luma)*(112.0/0.7874),b%2==1);
  }
  tile[k] = sample;
  workgroupBarrier();
  var h = 0.0;
  for (var j=0u;j<8;j++) { h += tile[y*8+j]*basis(x,j); }
  transposed[x*8+y] = h;
  workgroupBarrier();
  var v = 0.0;
  for (var j=0u;j<8;j++) { v += transposed[x*8+j]*basis(y,j); }
  let scan = lut[64+k];
  let scale = bitcast<f32>(lut[128+select(0u,64u,uv)+k]);
  let value = (v-select(0.0,dcBias,k==0))*scale;
  coeff[b*64+scan] = value;
  if (abs(value)>=minLevel) { atomicMax(&last,scan); }
  workgroupBarrier();
  if (k==0) { tmp[b] = atomicLoad(&last); }
}

// Insert the low n bits, MSB first. Adjacent slices can share a storage word.
fn put(pos:u32, n:u32, bits:u32) {
  let word = pos/32;
  let space = 32-pos%32;
  if (space>=n) {
    atomicOr(&stream[word],bits<<(space-n));
  } else {
    atomicOr(&stream[word],bits>>(n-space));
    atomicOr(&stream[word+1],bits<<(32+space-n));
  }
}

@compute @workgroup_size(128)
fn bigEndian(@builtin(global_invocation_id) id:vec3u) {
  let i = id.x;
  if (i>=arrayLength(&stream)) { return; }
  let w = atomicLoad(&stream[i]);
  atomicStore(&stream[i], (w>>24) | ((w>>8)&0xff00u) | ((w&0xff00u)<<8) | (w<<24));
}
