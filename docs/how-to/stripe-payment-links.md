# Take donations with Stripe Payment Links

**Type:** how-to. The section is `StripeDonation`. It is a row of links. Skewstone does not call Stripe, store a key, or run a checkout.

Each amount on the page opens a Payment Link you create in your own Stripe account. Donors pay Stripe. You can try the whole path in Stripe test mode before you switch the dashboard to live mode.

## 1. Create the links in Stripe test mode

1. Open the Stripe Dashboard and turn on **Test mode** (the switch in the dashboard).
2. Go to **Payment Links** and choose **New**.
3. For each suggested amount, add a one-time price (for example 25) and create the link. Copy the URL. A test link looks like `https://buy.stripe.com/test_00000000000000`.
4. For **Other amount**, create a Payment Link and turn on **Let customers decide what to pay**. That option is one-time only. Stripe does not offer a customer-chosen price on a subscription.
5. For **monthly** gifts, add a recurring monthly price and create a Payment Link for that price. Each monthly amount needs its own link.
6. A Stripe donation link may use `donate.stripe.com` instead of `buy.stripe.com`. Both are accepted. Any other address is refused.

Use a card number from Stripe’s test cards (for example `4242 4242 4242 4242`) when you try a test link. Do not paste a live link until you are ready to take real gifts, and do not paste a secret key anywhere in Skewstone.

## 2. Add the section

On the page, add a **Stripe donation** section.

- **Currency** is the symbol shown in front of each amount (for example `$` or `£`). Type the amount as the number (`25`). The symbol is added for you.
- **One-time amounts:** the number, a short line about what the gift does, and the Payment Link URL.
- **Other amount:** the words for the link, and the customer-chooses-price URL. Leave it out if you do not want it.
- **Monthly amounts:** the same shape, each pointing at a subscription Payment Link. When this row is filled in, the page shows a One-time group and a Monthly group. Both are ordinary links. There is no script.
- **Small print** is optional. “Payments are handled by Stripe.” is a clear default.
- **Add the page address for Stripe** appends `client_reference_id` set to the page’s address (the home page uses `home`). Stripe stores that on the Checkout Session so you can see which page the gift came from. It does not pre-fill an email. Payment Links also accept `prefilled_email` if you add it yourself in the Stripe URL; this section does not, because it does not know the visitor’s address.

Publish the page. The buttons are normal links to the URLs you pasted. The published page does not load Stripe’s JavaScript and does not change the page’s content security policy.

## What this is not

There is no payments engine in Skewstone: no Checkout Session created by this app, no webhook, no card form, and no Gift Aid. A registered donation form (for example Virtuous) is still the **Donation form** section.
