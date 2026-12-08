const fs=require('fs');const d=process.argv[2];const f=fs.readdirSync(d).sort().pop();const p=JSON.parse(fs.readFileSync(d+'/'+f));
const self=new Map();const dt=p.timeDeltas;const byId=new Map(p.nodes.map(n=>[n.id,n]));
p.samples.forEach((id,i)=>{const n=byId.get(id);const k=n.callFrame.functionName+' '+n.callFrame.url.split('/').pop()+':'+n.callFrame.lineNumber;self.set(k,(self.get(k)||0)+dt[i]);});
console.log([...self].sort((a,b)=>b[1]-a[1]).slice(0,Number(process.argv[3]||14)).map(([k,v])=>(v/1000).toFixed(0)+'ms '+k).join('\n'));
for (const x of fs.readdirSync(d)) fs.unlinkSync(d+'/'+x);
