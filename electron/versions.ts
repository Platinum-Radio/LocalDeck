export const versionPattern=/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const digits=/^\d+$/;
export function compareVersions(left:string,right:string){
 const a=left.match(versionPattern),b=right.match(versionPattern);
 if(!a||!b)throw new Error('De updateversie is ongeldig.');
 const order=(x:string,y:string)=>x===y?0:x>y?1:-1;
 const numericOrder=(x:string,y:string)=>{const a=BigInt(x),b=BigInt(y);return a===b?0:a>b?1:-1};
 for(let i=1;i<=3;i++){const result=numericOrder(a[i],b[i]);if(result)return result}
 if(!a[4]||!b[4])return a[4]===b[4]?0:a[4]?-1:1;
 const x=a[4].split('.'),y=b[4].split('.');
 for(let i=0;i<Math.min(x.length,y.length);i++){
  if(x[i]===y[i])continue;
  const xn=digits.test(x[i]),yn=digits.test(y[i]),result=xn&&yn?numericOrder(x[i],y[i]):xn!==yn?xn?-1:1:order(x[i],y[i]);
  if(result)return result;
 }
 if(x.length!==y.length)return x.length>y.length?1:-1;
 return 0;
}
