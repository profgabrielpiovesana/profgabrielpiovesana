import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto'
export function proteger(chave,oferta,dados){
 const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',chave,iv)
 c.setAAD(Buffer.from(oferta))
 const bytes=Buffer.concat([c.update(JSON.stringify(dados)),c.final()])
 return Buffer.concat([iv,c.getAuthTag(),bytes]).toString('base64')
}
export function ler(chave,oferta,valor){
 const b=Buffer.from(valor,'base64'),c=createDecipheriv('aes-256-gcm',chave,b.subarray(0,12))
 c.setAAD(Buffer.from(oferta))
 c.setAuthTag(b.subarray(12,28))
 return JSON.parse(Buffer.concat([c.update(b.subarray(28)),c.final()]).toString())
}
export function validCPF(cpf) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) return false;
  return [9,10].every(n=>{
    let sum=0;
    for(let i=0;i<n;i++) sum+=Number(cpf[i])*(n+1-i);
    return (sum*10%11)%10===Number(cpf[n]);
  });
}
