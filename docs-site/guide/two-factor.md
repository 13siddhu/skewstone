---
title: Two-factor sign-in
---

# Two-factor sign-in

Two-factor sign-in is optional. Each person turns it on for their own account. The public demo does not ask for a code, and it cannot be turned on there.

## Turn it on

1. Open **Your account**.
2. Under **Two-factor sign-in**, choose **Turn on**.
3. Add the secret, or the `otpauth://` address, to an authenticator app.
4. Enter the 6-digit code the app shows.
5. Save the eight recovery codes. They are shown once. Each code works a single time, instead of an app code.

The secret is stored encrypted. The next sign-in asks for the password, then the code.

## Turn it off

On **Your account**, enter your current password or a current code, then choose **Turn off**.

## Reset someone else

An admin resets another person's two-factor sign-in from **Settings › Users** (**Reset two-factor**). That person then signs in with a password only, and can turn it on again. Resetting your own account there is refused. Turn yours off from **Your account**.

## Locked out

On the server:

```bash
npm run reset-2fa -- someone@example.org
```

This turns two-factor sign-in off for that email. It prints the email only, never the secret.
