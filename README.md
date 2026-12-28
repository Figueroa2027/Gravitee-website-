# GRAVITEE Activewear website

Static site for www.graviteeactivewear.com, served free by GitHub Pages.

- `index.html`: the whole shop page. Prices, shipping and the on/off switches for checkout (`CHECKOUT_URL`) and email signup (`SIGNUP_ON`) are at the top of the script.
- `thank-you.html`: where Square sends shoppers after they pay.
- `checkout-worker/`: GRAVITEE's own checkout service (Cloudflare Worker). It makes one Square checkout page from the bag, using GRAVITEE's own Square account, kept separate from The Cosmetic Society. It is not live yet.
