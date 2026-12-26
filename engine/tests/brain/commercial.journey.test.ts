import { strict as assert } from 'node:assert';
import { assessCommercialJourney, JOURNEY_STAGES, type JourneySnapshot } from '../../brain/commercialJourney';

const empty = assessCommercialJourney();
assert.equal(empty.verdict, 'blocked');
assert.equal(empty.verifiedEndToEnd, false);
assert.equal(empty.blockers.length, JOURNEY_STAGES.length);

const pictureOnly = assessCommercialJourney({ product: { available: true, verified: false, sourceId: 'image-1' } });
assert.equal(pictureOnly.stages.product.verdict, 'unverified');
assert.equal(pictureOnly.stages.inventory.verdict, 'blocked');
assert.equal(pictureOnly.verifiedEndToEnd, false);

const full = Object.fromEntries(JOURNEY_STAGES.map(stage => [stage, { available: true, verified: true, sourceId: `proof-${stage}` }])) as JourneySnapshot;
assert.equal(assessCommercialJourney(full).verdict, 'ready');
assert.equal(assessCommercialJourney(full).verifiedEndToEnd, true);

const missingProfit = { ...full, profit: { available: true, verified: false, sourceId: 'estimate-only' } };
assert.equal(assessCommercialJourney(missingProfit).verdict, 'unverified');
assert.equal(assessCommercialJourney(missingProfit).verifiedEndToEnd, false);

const noSource = { ...full, inventory: { available: true, verified: true } };
assert.equal(assessCommercialJourney(noSource).stages.inventory.verdict, 'unverified');
console.log('commercial journey contract checks passed');
