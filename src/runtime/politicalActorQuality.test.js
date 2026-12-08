import test from "node:test";
import assert from "node:assert/strict";
import {reviewPoliticalActorQuality} from "./politicalAuthoringReview.js";
test("generated seat mirroring is review evidence, not an authored or universal error",()=>{
 const actor={politicalSystem:{representation:"electoral"},government:{legislatureSeats:100},parties:[40,30,20,10].map((n,i)=>({id:String(i),seats:n,support:{percent:n,basis:"generated-estimate"},publicDescription:"Test"}))};
 assert.equal(reviewPoliticalActorQuality(actor).seatShareMirroring,true);
 assert.equal(reviewPoliticalActorQuality(actor).publicContextCharacters,16);
 actor.parties[0].support.percent=41;
 assert.equal(reviewPoliticalActorQuality(actor).seatShareMirroring,false);
 actor.parties[0].support.percent=40;actor.parties[0].support.basis="authored";
 assert.equal(reviewPoliticalActorQuality(actor).seatShareMirroring,false);
});
