// 把 GLB 内嵌纹理抽成独立 PNG 文件（外部 URI），并压缩 buffer 去掉已废弃的纹理字节。
// 这样 GLTFLoader 直接用 /assets/char_texN.png 加载纹理（img-src 'self' 允许），不产生 blob: URL。
const fs=require('fs');
const SRC='D:/Users/79281/Downloads/20261016092550_79241daf.glb';
const OUT_GLB='public/assets/character.glb';
const OUT_DIR='public/assets';
const buf=fs.readFileSync(SRC);
let off=12, json=null, bin=null;
while(off<buf.length){const len=buf.readUInt32LE(off);const type=buf.readUInt32LE(off+4);const data=buf.subarray(off+8,off+8+len);
  if(type===0x4E4F534A)json=JSON.parse(data.toString('utf8'));
  else if(type===0x004E4942)bin=data;
  off+=8+len+((4-(len%4))%4);
}
const g=json;
// 找出被 images 引用的 bufferView 索引
const imgBV=new Set((g.images||[]).map(im=>im.bufferView).filter(v=>v!==undefined));
const bvs=g.bufferViews;
// 抽取纹理 PNG
(g.images||[]).forEach((img,i)=>{
  if(img.uri) return;
  const bv=bvs[img.bufferView];
  const bytes=bin.subarray(bv.byteOffset, bv.byteOffset+bv.byteLength);
  const mime=img.mimeType||(bytes[0]===0x89&&bytes[1]===0x50?'image/png':'image/jpeg');
  const name=`char_tex${i}.${mime==='image/png'?'png':'jpg'}`;
  fs.writeFileSync(`${OUT_DIR}/${name}`, bytes);
  g.images[i]={ uri:name }; // 相对 URI，解析到 /assets/char_texN.png
});
// 压缩 buffer：只保留非纹理的 bufferView 字节，按原序拼接
let newBuf=Buffer.alloc(0); const newOff={};
bvs.forEach((bv,i)=>{
  if(imgBV.has(i)){ bv.byteOffset=0; bv.byteLength=0; return; } // 废弃，置 0
  const bytes=bin.subarray(bv.byteOffset, bv.byteOffset+bv.byteLength);
  newOff[i]=newBuf.length; newBuf=Buffer.concat([newBuf, bytes]);
});
bvs.forEach((bv,i)=>{ if(!imgBV.has(i)) bv.byteOffset=newOff[i]; });
g.buffers[0].byteLength=newBuf.length;
// 重新打包 GLB
const jsonStr=JSON.stringify(g);
const jsonBuf=Buffer.from(jsonStr,'utf8');
const jsonPad=(4-(jsonBuf.length%4))%4; const jsonChunk=Buffer.alloc(jsonBuf.length+jsonPad); jsonBuf.copy(jsonChunk);
const binPad=(4-(newBuf.length%4))%4; const binChunk=Buffer.alloc(newBuf.length+binPad); newBuf.copy(binChunk);
const total=12+8+jsonChunk.length+8+binChunk.length;
const out=Buffer.alloc(total);
out.writeUInt32LE(0x46546C67,0); out.writeUInt32LE(2,4); out.writeUInt32LE(total,8);
let p=12;
out.writeUInt32LE(jsonChunk.length,p); out.writeUInt32LE(0x4E4F534A,p+4); jsonChunk.copy(out,p+8); p+=8+jsonChunk.length;
out.writeUInt32LE(binChunk.length,p); out.writeUInt32LE(0x004E4942,p+4); binChunk.copy(out,p+8);
fs.writeFileSync(OUT_GLB,out);
console.log(`GLB size now ${out.length} bytes; textures extracted to char_tex*.png`);
