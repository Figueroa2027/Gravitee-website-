// GRAVITEE Activewear checkout service (Cloudflare Worker, free plan).
// Gets the bag from graviteeactivewear.com and asks GRAVITEE's own Square account for ONE checkout page.
// Prices and shipping are decided here, never by the shopper's browser.
// Needs one secret in Cloudflare: SQUARE_TOKEN (GRAVITEE's Square production access token, NOT Cosmetic Society's).
//
// TO FILL IN once GRAVITEE's Square account and items exist:
//   LOCATION, FL_TAX, and the Square variation id for every SKU below (prices already match the site).

const LOCATION = '';          // GRAVITEE Square location id
const FL_TAX = '';            // GRAVITEE Square Florida tax id ('' = no tax line)
const SHIPPING_CENTS = 695;   // $6.95 (matches the site)
const FREE_OVER_CENTS = 3500; // free shipping at $35+
const SITE = 'https://www.graviteeactivewear.com';
const SUPPORT_EMAIL = 'info@graviteeactivewear.com';
const SQ = 'https://connect.squareup.com/v2';
const VERSION = '2025-10-16';

// Website SKU -> [Square variation id, price in cents]. The SKUs match what the website sends.
const SKUS = {
  'pack-pastel': ['', 2499], 'pack-violet': ['', 2499], 'pack-monochrome': ['', 2499], 'pack-wild': ['', 2499],
  'single-pink': ['', 1295], 'single-purple': ['', 1295], 'single-green': ['', 1295],
  'long-orange-light': ['', 1999], 'long-orange-medium': ['', 1999], 'long-orange-heavy': ['', 1999],
  'long-gray-light': ['', 1999], 'long-gray-medium': ['', 1999], 'long-gray-heavy': ['', 1999],
  'long-mint-light': ['', 1999], 'long-mint-medium': ['', 1999], 'long-mint-heavy': ['', 1999]
};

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

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });
    if (req.method !== 'POST') return reply({ ok: true, service: 'GRAVITEE checkout' }, 200, origin);
    if (!ALLOWED_ORIGINS.includes(origin)) return reply({ error: 'Not allowed.' }, 403, origin);
    if (!LOCATION || !env.SQUARE_TOKEN) return reply({ error: 'Checkout is not open yet.' }, 503, origin);

    let items, florida;
    try { const b = await req.json(); items = b.items; florida = b.fl === true; } catch (e) { return reply({ error: 'Your bag could not be read.' }, 400, origin); }
    if (!Array.isArray(items) || !items.length || items.length > 25) return reply({ error: 'Your bag is empty.' }, 400, origin);

    const qty = {};
    for (const it of items) {
      const q = Math.floor(Number(it && it.q)), s = SKUS[it && it.v];
      if (!s || !s[0] || !s[1] || !(q >= 1 && q <= 10)) return reply({ error: 'Something in your bag is not available. Please remove it and try again.' }, 400, origin);
      qty[it.v] = Math.min(10, (qty[it.v] || 0) + q);
    }
    const skus = Object.keys(qty);
    const subtotal = skus.reduce((t, k) => t + SKUS[k][1] * qty[k], 0);
    const shipping = FREE_OVER_CENTS && subtotal >= FREE_OVER_CENTS ? 0 : SHIPPING_CENTS;
    const tax = florida && FL_TAX;

    const r = await fetch(SQ + '/online-checkout/payment-links', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + env.SQUARE_TOKEN, 'Content-Type': 'application/json', 'Square-Version': VERSION },
      body: JSON.stringify({
        idempotency_key: crypto.randomUUID(),
        order: {
          location_id: LOCATION,
          source: { name: 'graviteeactivewear.com' },
          pricing_options: { auto_apply_taxes: false },
          line_items: skus.map(k => ({ catalog_object_id: SKUS[k][0], quantity: String(qty[k]) })),
          ...(tax ? { taxes: [{ uid: 'fl-tax', catalog_object_id: FL_TAX, scope: 'ORDER' }] } : {}),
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
