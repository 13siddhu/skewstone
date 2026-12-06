---
title: Take donations with Stripe Payment Links
---

# Take donations with Stripe Payment Links

A **Stripe donation** section is a row of links to Payment Links in your own Stripe account. Skewstone does not call Stripe, store a key, or take the card payment. Donors pay on Stripe.

You can try this in Stripe test mode before you take a real gift.

## Create the links

1. Open the Stripe Dashboard and turn on **Test mode**.
2. Go to **Payment Links** and choose **New**.
3. For each suggested amount, add a one-time price and create the link. Copy the URL. A test link looks like `https://buy.stripe.com/test_00000000000000`.
4. For an **Other amount** link, create a Payment Link and turn on **Let customers decide what to pay**. That option is one-time only.
5. For **monthly** gifts, add a recurring monthly price and create a Payment Link for it. Each monthly amount needs its own link.
6. A donation link may use `donate.stripe.com` instead of `buy.stripe.com`. Both are accepted. Any other address is refused.

Try a test link with a [Stripe test card](https://docs.stripe.com/testing) such as `4242 4242 4242 4242`. Do not paste a secret key into Skewstone.

## Add the section

On the page, add **Stripe donation**.

- Set the **currency** symbol (`$`, `£`). Type each amount as the number (`25`). The symbol is added in front of it.
- Each one-time row needs the number, a short line about what the gift does, and the Payment Link URL.
- **Other amount** is optional: the link text, and the customer-chooses-price URL.
- **Monthly amounts** are optional and use subscription Payment Links. When you add them, the page shows a One-time group and a Monthly group. Both are ordinary links. Nothing on the page runs JavaScript for this.
- **Small print** is optional, for example “Payments are handled by Stripe.”
- **Add the page address for Stripe** puts `client_reference_id` on each link, set to the page’s address (the home page uses `home`). Stripe keeps that on the Checkout Session so you can see which page the gift came from. The section does not pre-fill an email.

Publish the page and click an amount. It opens the Stripe page for that link. The published page does not load Stripe’s JavaScript.

Skewstone still has no shop, cart, or payments engine. A donation form from another provider, such as Virtuous, stays a separate section.

Next: [Review and publish](/guide/review-and-publish).
