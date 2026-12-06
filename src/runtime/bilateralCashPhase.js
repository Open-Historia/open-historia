/*! Open Historia - exact shared bilateral payment reservation. AGPL-3.0-or-later. */
// Internal arithmetic only: never grants source authority or constructs
// accounts. Inputs are accepted, post-priority exact cents and sourced
// endpoints. The owner of the fiscal clock determines obligation ordering.
export const MAX_BILATERAL_CASH_MINOR=10n**30n-1n;
const defaultFail=message=>{throw new Error("Bilateral cash: "+message);};
const identity=value=>typeof value==="string"&&value.length>0&&value===value.trim()
  &&value.length<=240&&![...value].some(ch=>ch.charCodeAt(0)<32);
const min=(a,b)=>a<b?a:b;

export function openBilateralCashPhase({cashByOwner,externalDebtByPayer=new Map(),
  reservedIncomeByOwner=new Map(),fail=defaultFail}={}){
  if(!(cashByOwner instanceof Map)||!(externalDebtByPayer instanceof Map)
    ||!(reservedIncomeByOwner instanceof Map))fail("invalid cash phase inputs");
  const amount=value=>{
    if(typeof value!=="bigint"||value<0n||value>MAX_BILATERAL_CASH_MINOR)fail("amount outside exact cash bounds");
    return value;
  };
  const cash=new Map(),debt=new Map(),reserved=new Map(),credits=new Map();
  for(const [key,value] of cashByOwner){
    if(!identity(key))fail("invalid account identity");
    cash.set(key,amount(value));
  }
  for(const [payer,basis] of externalDebtByPayer){
    if(!identity(payer)||cash.has(payer)||!basis||typeof basis!=="object"
      ||Object.keys(basis).length!==2||!Object.hasOwn(basis,"gdp")||!Object.hasOwn(basis,"debt"))
      fail("invalid modeled payer funding basis");
    const gdp=amount(basis.gdp),opening=amount(basis.debt);
    if(!gdp||opening>gdp*10n)fail("invalid modeled payer debt basis");
    debt.set(payer,{gdp,debt:opening});
  }
  for(const [key,value] of reservedIncomeByOwner){
    if(!cash.has(key))fail("reserved income requires a sourced account");
    const held=amount(value);
    if(held>cash.get(key))fail("reserved income exceeds available cash");
    if(held)reserved.set(key,held);
  }
  let closed=false;
  const pay=({payer,receiver,obligationMinor,externalRecipient=false}={})=>{
    if(closed)fail("cash phase already closed");
    const funding=debt.get(payer);
    if(!identity(payer)||!identity(receiver)||payer===receiver||typeof externalRecipient!=="boolean"
      ||(!funding&&!cash.has(payer))
      ||(externalRecipient?(cash.has(receiver)||debt.has(receiver)||Boolean(funding)):!cash.has(receiver)))
      fail("payment requires distinct sourced accounts or an explicit external endpoint");
    const obligation=amount(obligationMinor);
    const available=funding?min(funding.gdp*10n,MAX_BILATERAL_CASH_MINOR)-funding.debt:
      cash.get(payer)-(reserved.get(payer)??0n);
    const paid=min(available,obligation);
    if(funding)funding.debt+=paid;
    else cash.set(payer,cash.get(payer)-paid);
    if(!externalRecipient&&paid)credits.set(receiver,(credits.get(receiver)??0n)+paid);
    return paid;
  };
  const finish=()=>{
    if(closed)fail("cash phase already closed");
    const closing=new Map(cash),held=new Map(reserved);
    for(const [owner,incoming] of credits){
      closing.set(owner,amount(closing.get(owner)+incoming));
      held.set(owner,amount((held.get(owner)??0n)+incoming));
    }
    closed=true;
    return {cashByOwner:closing,externalDebtByPayer:debt,incomeByOwner:new Map(credits),
      reservedIncomeByOwner:held};
  };
  return {pay,finish};
}
