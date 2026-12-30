import assert from 'node:assert/strict';
import { preflightProductImage, safePublicMediaUrl, mediaDecisionForPlatform } from '../social/productMediaPreflight';

const resolver: any = async () => [{ address: '93.184.215.14', family: 4 }];
const okHead: any = async () => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '12345' } });
const good = await preflightProductImage('https://<scrubbed-url-domain>/real-product.jpg', { resolver, request: okHead });
assert.equal(good.ok, true);
assert.equal(mediaDecisionForPlatform({ requiresVideo: false, requiresMedia: true }, good).ready, true);
assert.equal(mediaDecisionForPlatform({ requiresVideo: true, requiresMedia: true }, good).ready, false);
assert.equal((await preflightProductImage('', { resolver, request: okHead })).ok, false);
assert.equal(await safePublicMediaUrl('http://<scrubbed-url-domain>/photo.jpg', resolver), null);
assert.equal(await safePublicMediaUrl('https://<scrubbed-url-domain>/photo.jpg', resolver), null);
assert.equal(await safePublicMediaUrl('https://<scrubbed-url-domain>/photo.jpg', resolver), null);
assert.equal(await safePublicMediaUrl('https://<scrubbed-url-domain>/photo.jpg', async () => [{ address: '10.0.0.1', family: 4 }] as any), null);
const badMime: any = async () => new Response(null, { status: 200, headers: { 'content-type': 'text/html' } });
assert.equal((await preflightProductImage('https://<scrubbed-url-domain>/a', { resolver, request: badMime })).ok, false);
const redirect: any = async () => new Response(null, { status: 302, headers: { location: 'http://<scrubbed-url-domain>' } });
assert.equal((await preflightProductImage('https://<scrubbed-url-domain>/a', { resolver, request: redirect })).ok, false);
console.log('product media preflight: PASS');
