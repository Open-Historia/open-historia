import test from "node:test";
import assert from "node:assert/strict";
import {draftRecordedLoan,parseFinanceMillions,inspectRecordedLoanForm} from "./recordedLoanDraft.js";
import {canonicalMinorFromModeledMoney} from "./economicDisplayCurrency.js";
test("only explicit unique tokens prefill the recorded-loan review, with no approval or consent inferred",()=>{
 const e={date:"1912-01-03",description:"A 30-year consolidated loan of \u20ac500 million was floated with a 3% guaranteed return. Funds are earmarked for industrial credits."};
 const draft=draftRecordedLoan(e);
 assert.equal(draft.amount,"500");assert.equal(draft.currency,"EUR");assert.equal(draft.rate,"3");assert.equal(draft.maturity,"1942-01-03");
 assert.equal(draft.earmark,"industrial credits");assert.equal(draft.proceedsScope,"restricted");
 assert.equal(draft.sourceEvidence,e.description);
 assert.equal(draft.confirmed,undefined);assert.equal(draft.lenderKey,undefined);assert.equal(draft.debtTreatment,undefined);
 const ambiguous=draftRecordedLoan({...e,description:e.description+" Another USD 5 million loan for 5-year terms at 2%."});
 assert.equal(ambiguous.amount,"");assert.equal(ambiguous.rate,"");assert.equal(ambiguous.maturity,"");
 assert.equal(draftRecordedLoan({date:e.date,description:"A loan is being discussed."}).proceedsScope,"");
});
test("millions input and modeled conversion round exactly once in integer minor units",()=>{
 assert.equal(parseFinanceMillions("500"),50000000000);
 assert.equal(canonicalMinorFromModeledMoney(parseFinanceMillions("500"),2,"EUR"),58320000000);
 assert.equal(canonicalMinorFromModeledMoney(1,2,"USD"),1);
 assert.equal(parseFinanceMillions("0.00000001"),1);
 assert.equal(parseFinanceMillions("0.000000001"),null);
 assert.equal(parseFinanceMillions("1,000"),null);
 assert.equal(parseFinanceMillions("1e3"),null);
 assert.equal(parseFinanceMillions("9007199254740991"),null);
 assert.equal(canonicalMinorFromModeledMoney(10,2,"historical lev"),null);
 assert.equal(canonicalMinorFromModeledMoney(Number.MAX_SAFE_INTEGER,2,"EUR"),null);
});

test("recorded loan readiness reports all missing confirmations and selections, without requiring an earmark allocation",()=>{
 const source={id:"loan",date:"1912-01-03",description:"A 30-year consolidated loan of EUR 500 million was floated with a 3% guaranteed return. Funds are earmarked for industrial credits."};
 const options={source,gameDate:"1912-02-05",displayCurrency:"EUR",lenderKeys:["market:domestic","market:international"]};
 const form={sourceId:source.id,...draftRecordedLoan(source),minorDigits:"2",valuation:"modeled",lenderKey:"",debtTreatment:"",fullUnspentOutstanding:false,annualCouponConfirmed:false,projectIds:[]};
 assert.deepEqual(inspectRecordedLoanForm(form,options).errors,{lenderKey:"Required",debtTreatment:"Required",fullUnspentOutstanding:"Required",annualCouponConfirmed:"Required"});
 const complete={...form,lenderKey:"market:domestic",debtTreatment:"alreadyIncluded",fullUnspentOutstanding:true,annualCouponConfirmed:true};
 const result=inspectRecordedLoanForm(complete,options);assert.deepEqual(result.errors,{});assert.equal(result.limitMinor,58320000000);assert.equal(result.annualRateBps,300);
 assert.deepEqual(inspectRecordedLoanForm({...complete,rate:"101",amount:"0",maturity:"1912-02-01",earmark:"fabricated"},options).errors,{amount:"Invalid value",rate:"Invalid value",maturity:"Invalid value",earmark:"Invalid value"});
 assert.deepEqual(inspectRecordedLoanForm({...complete,valuation:"reviewed",equivalent:""},options).errors,{equivalent:"Required"});
 assert.deepEqual(inspectRecordedLoanForm({...complete,sourceId:"wrong"},options).errors,{sourceId:"Required"});
});
