// PDF local A4. O navegador desenha o texto para preservar a tipografia e os
// caracteres do contrato sem depender de um serviço remoto ou fonte externa.
export async function contratoPDF({texto,aceite,plano}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1488;
  canvas.height = 2105;
  const c = canvas.getContext('2d', {alpha:false});
  c.scale(2.5,2.5);
  const pages = [[]];
  const font = bold => (bold ? 'bold ' : '') + '11px Arial, sans-serif';
  for (const raw of texto.split(/\r\n?|\n/)) {
    const bold = /^\d+\.\s/.test(raw);
    c.font = font(bold);
    let line = '';
    for (const word of raw.split(/(\s+)/u)) {
      if (c.measureText(line+word).width > 498) {
        if (line) pages.at(-1).push({line,bold});
        line = '';
        if (!word.trim()) continue;
      }
      if (c.measureText(word).width > 498) {
        for (const char of word) {
          if (c.measureText(line+char).width > 498) {
            pages.at(-1).push({line,bold}); line = '';
          }
          line += char;
        }
      } else line += word;
    }
    pages.at(-1).push({line,bold});
  }
  const lines = pages.pop();
  while (lines.length) {
    const count = lines.length > 40 && lines[39].bold ? 39 : 40;
    pages.push(lines.splice(0,count));
  }
  const out=[], offsets=[0];
  let size=0;
  function append(part) {
    const bytes = typeof part === 'string' ? new TextEncoder().encode(part) : part;
    out.push(bytes); size += bytes.length;
  }
  function object(id,body,stream) {
    offsets[id]=size;
    append(id+' 0 obj\n'+body);
    if (stream) {
      append('\nstream\n'); append(stream); append('\nendstream');
    }
    append('\nendobj\n');
  }
  append('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>');
  for (const [i,rows] of pages.entries()) {
    c.fillStyle='#fff'; c.fillRect(0,0,596,843);
    c.fillStyle='#086397'; c.font='bold 10px Arial';
    c.fillText('PROF. GABRIEL PIOVESANA   /   CONTRATO DE AULAS',48,46);
    c.fillStyle='#10263c'; c.font='bold 17px Arial'; c.fillText(plano,48,74);
    c.font='10px Arial'; c.fillText(aceite,48,94);
    c.fillStyle='#9dc9de'; c.fillRect(48,107,499,1);
    c.fillStyle='#10263c';
    rows.forEach(({line,bold},n)=>{c.font=font(bold); c.fillText(line,48,132+16.5*n);});
    c.fillStyle='#465d70'; c.font='10px Arial';
    c.fillText('Cópia do termo aceito no portal',48,808);
    c.fillText((i+1)+' / '+pages.length,505,808);
    const jpg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.94));
    const bytes=new Uint8Array(await jpg.arrayBuffer());
    const id=3+i*3;
    object(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /P '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R >>');
    object(id+1,'<< /Type /XObject /Subtype /Image /Width 1488 /Height 2105 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.length+' >>',bytes);
    const paint='q 595 0 0 842 0 0 cm /P Do Q';
    object(id+2,'<< /Length '+paint.length+' >>',paint);
  }
  const start=size;
  append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10,'0')+' 00000 n \n');
  append('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');
  return new Blob(out,{type:'application/pdf'});
}
