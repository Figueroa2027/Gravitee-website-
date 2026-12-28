// GRAVITEE Activewear checkout service (Cloudflare Worker, free plan).
// Gets the bag from the website and asks GRAVITEE's own Square account for ONE checkout page.
// Prices, tax and shipping are decided here, never by the shopper's browser.
// Needs one secret in Cloudflare: SQUARE_TOKEN (GRAVITEE's Square production access token, NOT Cosmetic Society's).
// Nothing has to be set up in Square first: the service finds GRAVITEE's location itself
// and sends each band as a named line with its price, so no Square item ids are needed.

// PAUSE SWITCH: true = no new checkouts (the site's bag shows "Checkout opens soon"). Set to false to reopen.
// Paused 12-27 until GRAVITEE's Florida sales tax registration is done.
const CHECKOUT_PAUSED = true;

const SHIPPING_CENTS = 695;   // $6.95 (matches the site)
const FREE_OVER_CENTS = 3500; // free shipping at $35+
const FL_TAX = { name: 'Florida sales tax', percentage: '7.5' }; // only added when the shopper says the order ships to Florida
const SITE = 'https://www.graviteeactivewear.com';
const SUPPORT_EMAIL = 'info@graviteeactivewear.com';
const SQ = 'https://connect.squareup.com/v2';
const VERSION = '2025-10-16';

// Website SKU -> [name on the Square receipt, price in cents]. The SKUs match what the website sends.
const PACK = 2499, SINGLE = 1295, LONG = 1999;
const SKUS = {
  'pack-pastel': ['The Pastel Edit 3-pack', PACK], 'pack-violet': ['The Violet Edit 3-pack', PACK],
  'pack-monochrome': ['The Monochrome Edit 3-pack', PACK], 'pack-wild': ['The Wild Edit 3-pack', PACK],
  'single-pink': ['Single short band, Pink (Medium)', SINGLE], 'single-purple': ['Single short band, Purple (Heavy)', SINGLE],
  'single-mint-green': ['Single short band, Mint Green (Light)', SINGLE]
};
// Each long print comes in one strength only.
SKUS['long-orange-heavy'] = ['The Leopard Edit long band, Orange leopard (Heavy)', LONG];
SKUS['long-gray-medium'] = ['The Leopard Edit long band, Gray leopard (Medium)', LONG];
SKUS['long-pastel-light'] = ['The Leopard Edit long band, Pastel leopard (Light)', LONG];

const ALLOWED_ORIGINS = [SITE, 'https://graviteeactivewear.com', 'https://figueroa2027.github.io'];

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : SITE,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}
const reply = (body, status, origin) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors(origin) } });

// GRAVITEE's main Square location, looked up once and remembered while the service stays warm.
let cachedLocation = null;
async function getLocation(env) {
  if (cachedLocation) return { id: cachedLocation, cards: true };
  const r = await fetch(SQ + '/locations', { headers: { 'Authorization': 'Bearer ' + env.SQUARE_TOKEN, 'Square-Version': VERSION } });
  if (!r.ok) { console.log('locations error', r.status, await r.text()); return null; }
  const list = ((await r.json()).locations || []).filter(l => l.status === 'ACTIVE');
  const loc = list.find(l => l.type === 'PHYSICAL') || list[0];
  if (!loc) return null;
  const cards = (loc.capabilities || []).includes('CREDIT_CARD_PROCESSING');
  if (cards) cachedLocation = loc.id; // only remember it once Square has turned on card payments
  return { id: loc.id, cards };
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });
    if (req.method !== 'POST') return reply({ ok: true, service: 'GRAVITEE checkout', paused: CHECKOUT_PAUSED, ...(env.SQUARE_TOKEN ? await (async () => { const l = await getLocation(env); return { square_connected: !!l, card_payments_on: !CHECKOUT_PAUSED && !!(l && l.cards) }; })() : { square_connected: false }) }, 200, origin);
    if (!ALLOWED_ORIGINS.includes(origin)) return reply({ error: 'Not allowed.' }, 403, origin);
    if (CHECKOUT_PAUSED) return reply({ error: 'Online checkout opens soon. Email info@graviteeactivewear.com to order.' }, 503, origin);
    if (!env.SQUARE_TOKEN) return reply({ error: 'Checkout is not open yet.' }, 503, origin);
    const location = await getLocation(env);
    if (!location) return reply({ error: 'Checkout is busy right now. Please try again in a minute.' }, 502, origin);
    if (!location.cards) return reply({ error: 'Online checkout opens soon. Email info@graviteeactivewear.com to order.' }, 503, origin);

    let items, florida;
    try { const b = await req.json(); items = b.items; florida = b.fl === true; } catch (e) { return reply({ error: 'Your bag could not be read.' }, 400, origin); }
    if (!Array.isArray(items) || !items.length || items.length > 25) return reply({ error: 'Your bag is empty.' }, 400, origin);

    const qty = {};
    for (const it of items) {
      const q = Math.floor(Number(it && it.q)), s = SKUS[it && it.v];
      if (!s || !(q >= 1 && q <= 10)) return reply({ error: 'Something in your bag is not available. Please remove it and try again.' }, 400, origin);
      qty[it.v] = Math.min(10, (qty[it.v] || 0) + q);
    }
    const skus = Object.keys(qty);
    const subtotal = skus.reduce((t, k) => t + SKUS[k][1] * qty[k], 0);
    const shipping = FREE_OVER_CENTS && subtotal >= FREE_OVER_CENTS ? 0 : SHIPPING_CENTS;

    const r = await fetch(SQ + '/online-checkout/payment-links', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + env.SQUARE_TOKEN, 'Content-Type': 'application/json', 'Square-Version': VERSION },
      body: JSON.stringify({
        idempotency_key: crypto.randomUUID(),
        order: {
          location_id: location.id,
          source: { name: 'graviteeactivewear.com' },
          pricing_options: { auto_apply_taxes: false },
          line_items: skus.map(k => ({ name: SKUS[k][0], quantity: String(qty[k]), base_price_money: { amount: SKUS[k][1], currency: 'USD' }, metadata: { sku: k } })),
          ...(florida ? { taxes: [{ uid: 'fl-tax', name: FL_TAX.name, percentage: FL_TAX.percentage, scope: 'ORDER' }] } : {}),
          metadata: { ship_state_chosen: florida ? 'FL' : 'OTHER' }
        },
        ...(florida ? { pre_populated_data: { buyer_address: { country: 'US', administrative_district_level_1: 'FL' } } } : {}),
        checkout_options: {
          ask_for_shipping_address: true,
          shipping_fee: { name: shipping ? 'Shipping' : 'Free shipping', charge: { amount: shipping, currency: 'USD' } },
          redirect_url: SITE + '/thank-you.html',
          merchant_support_email: SUPPORT_EMAIL,
          enable_coupon: false
        }
      })
    });
    const res = await r.json();
    if (!r.ok || !res.payment_link) {
      console.log('square error', JSON.stringify(res.errors || res));
      return reply({ error: 'Checkout is not available right now. Please try again in a minute.' }, 502, origin);
    }
    return reply({ url: res.payment_link.url }, 200, origin);
  }
};
