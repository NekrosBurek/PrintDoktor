// Provera racunanja deljenja slike na listove: node tools/test-tiles.js
const fs=require('fs'),vm=require('vm'),assert=require('assert')
const ctx={window:{},document:{}};vm.createContext(ctx)
vm.runInContext(fs.readFileSync(require('path').join(__dirname,'..','src','renderer','js','editor.js'),'utf8'),ctx)
const E=ctx.window.Editor
// A3 slika na A4 uspravno, margina 10, bez preklopa: 297x420 -> kolone ceil(297/190)=2, redovi ceil(420/277)=2
let p=E.planTiles({paper:{w:210,h:297},m:10,overlap:0,size:{w:297,h:420}})
assert.strictEqual(p.cols,2);assert.strictEqual(p.rows,2);assert.strictEqual(p.tiles.length,4)
// slika centrirana: ukupno 380x554, pomeraj (380-297)/2=41.5
assert.strictEqual(p.tiles[0].crop.xMm,41.5); assert.strictEqual(p.tiles[1].crop.xMm,41.5-190)
// preklop 10: korak 180
p=E.planTiles({paper:{w:210,h:297},m:10,overlap:10,size:{w:370,h:200},cols:2,rows:1})
assert.strictEqual(p.tiles[1].crop.xMm-p.tiles[0].crop.xMm,-180)
// rucno 3x2
p=E.planTiles({paper:{w:210,h:297},m:0,overlap:0,size:{w:630,h:594},cols:3,rows:2})
assert.strictEqual(p.tiles.length,6); assert.strictEqual(p.tiles[5].crop.xMm,-420); assert.strictEqual(p.tiles[5].crop.yMm,-297)
// preveliki preklop
assert.strictEqual(E.planTiles({paper:{w:210,h:297},m:10,overlap:200,size:{w:1,h:1}}),null)
// jednaki delovi 2x2, A4 slika (190x277) na A4 sa marginom 10 -> delovi 95x138.5, iste razmere
p=E.planTiles({paper:{w:210,h:297},m:10,overlap:0,size:{w:190,h:277},cols:2,rows:2,equal:true})
assert.strictEqual(p.tiles.length,4); assert.strictEqual(p.tiles[3].wMm,95); assert.strictEqual(p.tiles[3].crop.xMm,-95); assert.strictEqual(p.tiles[3].crop.yMm,-138.5); assert.strictEqual(p.tiles[3].crop.wMm,190)
// preklop samo izmedju delova
p=E.planTiles({paper:{w:210,h:297},m:10,overlap:5,size:{w:190,h:277},cols:2,rows:1,equal:true})
assert.strictEqual(p.tiles[0].wMm,100); assert.strictEqual(p.tiles[1].wMm,95)
// deo prevelik -> greska, nema smanjivanja
assert.ok(E.planTiles({paper:{w:210,h:297},m:10,overlap:0,size:{w:600,h:800},cols:2,rows:2,equal:true}).error)
console.log('OK')
